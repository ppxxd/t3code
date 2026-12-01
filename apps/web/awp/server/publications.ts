// @effect-diagnostics nodeBuiltinImport:off - Pin human-confirmed publication plans and durably record attempts before any external write.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import {
  ActionReceipt,
  PublicationInput,
  PublicationPreview,
  ProviderError,
  type Settings,
} from "@t3tools/contracts/awpData";
import type { AwpStorage, PublicationRecord } from "@t3tools/contracts/awp";
import { contextKey } from "@t3tools/shared/awpHistory";
import { connectPublicationMcp, type PublicationConnection } from "./publicationMcp";
const Text = Schema.String;
const User = Schema.Struct({ login: Text });
const Pull = Schema.Struct({
  number: Schema.Int,
  html_url: Text,
  state: Text,
  draft: Schema.Boolean,
  merged: Schema.Boolean,
  user: User,
  head: Schema.Struct({ sha: Text }),
  base: Schema.Struct({ sha: Text }),
  changed_files: Schema.optional(Schema.Int),
});
const Review = Schema.Struct({
  id: Schema.Number,
  state: Text,
  body: Schema.optional(Text),
  html_url: Text,
  user: User,
  commit_id: Schema.optional(Text),
  submitted_at: Schema.optional(Text),
});
const Files = Schema.Array(Schema.Struct({ filename: Text, patch: Schema.optional(Text) }));
const decodeUser = Schema.decodeUnknownSync(User);
const decodePull = Schema.decodeUnknownSync(Pull);
const decodeReviews = Schema.decodeUnknownSync(Schema.Array(Review));
const decodeReceipt = Schema.decodeUnknownSync(ActionReceipt);
const decodeInput = Schema.decodeSync(PublicationInput);
const decodeFiles = Schema.decodeUnknownSync(Files);
const digest = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const repoKey = (url: string) => url.replace(/\/$/, "").toLowerCase();
const fail = (
  code: "INVALID_ACTION" | "STALE_HEAD" | "INVALID_RESPONSE",
  message: string,
): never => {
  throw new ProviderError({ code, message });
};
type Plan = {
  preview: PublicationPreview;
  context: Settings;
  key: string;
  record: PublicationRecord;
  wireBody: string;
};
export class Publications {
  private readonly plans = new Map<string, Plan>();
  private running = false;
  constructor(
    private readonly storage: AwpStorage,
    private readonly connect: (signal: AbortSignal) => Promise<PublicationConnection> = (signal) =>
      connectPublicationMcp(process.env.AWP_PUBLICATION_CONFIG, signal),
    private readonly now = () => Date.now(),
  ) {}
  private args(input: PublicationInput) {
    const url = new URL(input.repositoryUrl);
    const path = url.pathname.split("/").filter(Boolean);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      path.length !== 2 ||
      path.some((p) => !/^[-\w.]+$/.test(p))
    )
      fail("INVALID_ACTION", "Нужен URL репозитория GitHub или GHES.");
    return { owner: path[0]!, repo: path[1]!, pullNumber: input.number };
  }
  private async target(
    connection: PublicationConnection,
    context: Settings,
    input: PublicationInput,
    baseSha?: string,
  ) {
    if (
      context.provider !== "mcp" ||
      !context.repositories.some((r) => repoKey(r) === repoKey(input.repositoryUrl)) ||
      !connection.repositories.some((r) => repoKey(r) === repoKey(input.repositoryUrl))
    )
      fail("INVALID_ACTION", "Публикация запрещена для этой области или репозитория.");
    const me = decodeUser(await connection.call("get_me", {}));
    if (
      me.login.toLowerCase() !== connection.login.toLowerCase() ||
      me.login.toLowerCase() !== context.gitLogin.toLowerCase()
    )
      fail("INVALID_ACTION", "Учетная запись публикации не совпадает с Git login в Settings.");
    const pr = decodePull(
      await connection.call("pull_request_read", { ...this.args(input), method: "get" }),
    );
    if (
      pr.number !== input.number ||
      pr.html_url !== `${input.repositoryUrl.replace(/\/$/, "")}/pull/${input.number}`
    )
      fail("INVALID_RESPONSE", "MCP вернул другой PR.");
    if (pr.head.sha !== input.headSha || (baseSha && pr.base.sha !== baseSha))
      fail(
        "STALE_HEAD",
        "HEAD или база PR изменились. Обновите данные и подготовьте действие заново.",
      );
    if (!/^[a-f0-9]{40,64}$/i.test(pr.base.sha) || pr.state !== "open" || pr.draft || pr.merged)
      fail("INVALID_ACTION", "Действие требует открытого PR, готового к ревью.");
    if (input.kind !== "comment" && pr.user.login.toLowerCase() === me.login.toLowerCase())
      fail("INVALID_ACTION", "Нельзя отправить решение по собственному PR.");
    return pr;
  }
  private async reviews(connection: PublicationConnection, input: PublicationInput) {
    const all: (typeof Review.Type)[] = [];
    for (let page = 1; page <= 100; page++) {
      const rows = decodeReviews(
        await connection.call("pull_request_read", {
          ...this.args(input),
          method: "get_reviews",
          page,
          perPage: 100,
        }),
      );
      all.push(...rows);
      if (rows.length < 100) return all;
    }
    return fail("INVALID_RESPONSE", "Не удалось подтвердить полную историю ревью.");
  }
  private receipt(plan: Plan, record: PublicationRecord): ActionReceipt {
    return decodeReceipt({
      id: record.url,
      prId: record.prId,
      headSha: record.headSha,
      kind: record.kind,
      body: plan.preview.input.body,
      inline: null,
      createdAt: record.occurredAt,
      source: "mcp",
      url: record.url,
    });
  }
  private async reconcile(
    connection: PublicationConnection,
    plan: Plan,
    record: PublicationRecord,
  ) {
    const matches = (await this.reviews(connection, plan.preview.input)).filter(
      (r) =>
        r.body === plan.wireBody &&
        r.user.login.toLowerCase() === record.actor.toLowerCase() &&
        r.commit_id === record.headSha &&
        r.state ===
          { approve: "APPROVED", request_changes: "CHANGES_REQUESTED", comment: "COMMENTED" }[
            record.kind
          ],
    );
    if (matches.length !== 1)
      return fail(
        "INVALID_ACTION",
        "Результат отправки пока не подтверждён. Повторная публикация заблокирована; проверьте PR и повторите проверку результата.",
      );
    const row = matches[0]!;
    const url = new URL(row.html_url);
    if (
      !row.submitted_at ||
      !Number.isSafeInteger(row.id) ||
      row.id <= 0 ||
      url.origin !== new URL(record.repository).origin ||
      url.pathname !== new URL(plan.preview.url).pathname ||
      url.hash !== `#pullrequestreview-${row.id}`
    )
      return fail("INVALID_RESPONSE", "Некорректная квитанция GitHub.");
    const confirmed = {
      ...record,
      state: "confirmed" as const,
      nativeId: String(row.id),
      url: row.html_url,
      occurredAt: new Date(row.submitted_at).toISOString(),
    };
    await this.storage.savePublication(confirmed);
    return this.receipt(plan, confirmed);
  }
  async prepare(
    context: Settings,
    raw: PublicationInput,
    external?: AbortSignal,
  ): Promise<PublicationPreview> {
    const input = decodeInput(raw);
    if (input.kind !== "approve" && !input.body.trim())
      fail("INVALID_ACTION", "Добавьте текст комментария или причину Request changes.");
    if (input.body.includes("[awp:"))
      fail("INVALID_ACTION", "Текст содержит служебную метку другого действия.");
    await this.storage.initialize();
    const signal = AbortSignal.any([AbortSignal.timeout(120_000), ...(external ? [external] : [])]);
    const connection = await this.connect(signal);
    try {
      const pr = await this.target(connection, context, input);
      // Prove the file list is complete, including patches, rather than approving a truncated read.
      let count = 0;
      const paths = new Set<string>();
      for (let page = 1; page <= 100; page++) {
        const files = decodeFiles(
          await connection.call("pull_request_read", {
            ...this.args(input),
            method: "get_files",
            page,
            perPage: 100,
          }),
        );
        for (const file of files) {
          if (paths.has(file.filename) || !file.patch)
            fail("INVALID_RESPONSE", "Полный текстовый diff недоступен. Действие не подготовлено.");
          paths.add(file.filename);
        }
        count += files.length;
        if (files.length < 100) break;
        if (page === 100)
          fail("INVALID_RESPONSE", "Diff превышает предел публикационного адаптера.");
      }
      if (count !== pr.changed_files)
        fail("INVALID_RESPONSE", "Количество файлов не совпало с PR.");
      const key = digest([
        repoKey(input.repositoryUrl),
        input.number,
        input.headSha,
        pr.base.sha,
        connection.login.toLowerCase(),
        input.kind,
        input.body,
      ]);
      const wireBody = `${input.body}${input.body ? "\n\n" : ""}[awp:${key}]`;
      for (const [token, plan] of this.plans)
        if (Date.parse(plan.preview.expiresAt) <= this.now()) this.plans.delete(token);
      if (this.plans.size >= 30)
        fail(
          "INVALID_ACTION",
          "Слишком много подготовленных действий. Дождитесь истечения их срока.",
        );
      const preview = {
        token: NodeCrypto.randomUUID(),
        expiresAt: new Date(this.now() + 5 * 60_000).toISOString(),
        input: { ...input, body: wireBody },
        baseSha: pr.base.sha,
        actor: connection.login,
        url: pr.html_url,
      };
      const record: PublicationRecord = {
        key,
        scope: contextKey(context),
        repository: input.repositoryUrl,
        prId: input.prId,
        number: input.number,
        headSha: input.headSha,
        baseSha: pr.base.sha,
        actor: connection.login,
        kind: input.kind,
        attemptedAt: new Date(this.now()).toISOString(),
        state: "attempted",
      };
      this.plans.set(preview.token, {
        preview: { ...preview, input },
        context,
        key,
        record,
        wireBody,
      });
      return preview;
    } finally {
      await connection.close();
    }
  }
  async confirm(token: string, external?: AbortSignal): Promise<ActionReceipt> {
    const plan = this.plans.get(token);
    if (!plan || Date.parse(plan.preview.expiresAt) <= this.now())
      return fail("INVALID_ACTION", "Подтверждение истекло. Подготовьте действие заново.");
    if (this.running) fail("INVALID_ACTION", "Уже выполняется публикация. Дождитесь квитанции.");
    this.running = true;
    // Once confirmed, complete read-back and durable bookkeeping even if the browser disconnects.
    const signal = AbortSignal.timeout(120_000);
    try {
      external?.throwIfAborted();
      const connection = await this.connect(signal);
      try {
        const records = await this.storage.listPublications();
        const prior = records.find((r) => r.key === plan.key);
        if (prior?.state === "confirmed") return this.receipt(plan, prior);
        if (prior) return await this.reconcile(connection, plan, prior);
        if (
          records.some(
            (r) =>
              r.state === "attempted" &&
              repoKey(r.repository) === repoKey(plan.record.repository) &&
              r.number === plan.record.number &&
              r.actor.toLowerCase() === plan.record.actor.toLowerCase(),
          )
        )
          return fail(
            "INVALID_ACTION",
            "Есть отправка с неизвестным результатом для этого PR. Сначала подтвердите её исход; новый текст не будет отправлен.",
          );
        await this.target(connection, plan.context, plan.preview.input, plan.record.baseSha);
        const reviews = await this.reviews(connection, plan.preview.input);
        if (
          reviews.some(
            (r) =>
              r.state === "PENDING" &&
              r.user.login.toLowerCase() === connection.login.toLowerCase(),
          )
        )
          fail(
            "INVALID_ACTION",
            "У этой учетной записи есть незавершённое ревью. Завершите его в GitHub.",
          );
        await this.target(connection, plan.context, plan.preview.input, plan.record.baseSha);
        external?.throwIfAborted();
        await this.storage.savePublication(plan.record);
        // One pinned operation only. Its response is not a receipt and it is never retried.
        try {
          await connection.call("pull_request_review_write", {
            ...this.args(plan.preview.input),
            method: "create",
            event: { approve: "APPROVE", request_changes: "REQUEST_CHANGES", comment: "COMMENT" }[
              plan.record.kind
            ],
            commitID: plan.record.headSha,
            body: plan.wireBody,
          });
        } catch {
          /* An uncertain write is resolved by reading the native review marker. */
        }
        return await this.reconcile(connection, plan, plan.record);
      } finally {
        await connection.close();
      }
    } finally {
      this.running = false;
    }
  }
}
