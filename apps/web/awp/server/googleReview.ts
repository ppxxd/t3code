// @effect-diagnostics nodeBuiltinImport:off - Execute only the administrator-configured trusted Google Review workflow; source repositories stay remote and read-only.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import { ProviderError, type ReviewInput, type Settings } from "@t3tools/contracts/awpData";
import { ReviewReport, type AwpStorage } from "@t3tools/contracts/awp";
import { contextKey } from "@t3tools/shared/awpHistory";
import { compactReview } from "../../src/features/awp/storage/browser";
import { GigacodeAgent } from "./gigacodeAgent";
import { ReviewReports } from "./reviewReports";
const Text = Schema.String;
const Finding = Schema.Struct({
  severity: Schema.Literals(["Required", "Optional", "Nit", "FYI"]),
  origin: Text,
  title: Text,
  file: Text,
  line: Schema.Int,
  changedLine: Schema.Boolean,
  scenario: Text,
  proof: Text,
  impact: Text,
  fix: Text,
});
const Machine = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  markdown: Text,
  findings: Schema.Array(Finding),
  files: Schema.Array(Schema.Struct({ path: Text, status: Text, patchAvailable: Schema.Boolean })),
  freshness: Schema.NullOr(
    Schema.Struct({ status: Text, headSha: Text, baseSha: Text, reason: Text }),
  ),
  draft: Schema.Struct({
    headSha: Text,
    baseSha: Text,
    diffBaseSha: Text,
    complete: Schema.Boolean,
    target: Schema.Struct({ url: Text }),
    purpose: Schema.Struct({ userNeed: Text, implementation: Text, before: Text, after: Text }),
    limitations: Schema.Array(Text),
  }),
});
const decode = Schema.decodeUnknownSync(Machine);
const decodeReport = Schema.decodeUnknownSync(ReviewReport);
type Step = { stepId?: string; tools?: readonly string[]; schema: Record<string, unknown> };
export class GoogleReview {
  private running = false;
  constructor(
    private readonly agent: GigacodeAgent,
    private readonly storage: AwpStorage,
    readonly reports: ReviewReports,
    private readonly workflowPath = process.env.AWP_GOOGLE_REVIEW_WORKFLOW ??
      NodePath.resolve(import.meta.dirname, "../../../../infra/awp/google-review/pr-review.js"),
  ) {}
  async run(context: Settings, input: ReviewInput, external?: AbortSignal) {
    if (context.provider !== "mcp")
      throw new ProviderError({
        code: "INVALID_ACTION",
        message: "Для реального ревью выберите MCP.",
      });
    if (!this.workflowPath || !NodePath.isAbsolute(this.workflowPath))
      throw new ProviderError({
        code: "NOT_CONFIGURED",
        message: "Google Review не настроен: задайте AWP_GOOGLE_REVIEW_WORKFLOW на сервере.",
      });
    if (this.running)
      throw new ProviderError({
        code: "CLI_BUSY",
        message: "Google Review уже выполняется. Дождитесь результата.",
      });
    this.running = true;
    const signal = AbortSignal.any([
      ...(external ? [external] : []),
      AbortSignal.timeout(10 * 60_000),
    ]);
    try {
      const source = await NodeFSP.readFile(this.workflowPath, "utf8");
      const target = await this.agent.execute(
        { method: "getReviewTarget", context, input },
        signal,
      );
      if (target.method !== "getReviewTarget" || !("pr" in target.data))
        throw new Error("Invalid review target");
      const snapshot = target.data;
      if (!snapshot.completeDiff || snapshot.pr.state !== "open")
        throw new ProviderError({
          code: "INVALID_RESPONSE",
          message: "Ревью требует открытого PR и полного diff без усечения.",
        });
      let calls = 0;
      const step = async (prompt: string, options: Step) => {
        signal.throwIfAborted();
        if (++calls > 64) throw new Error("AWP review workflow step limit exceeded");
        if (options.stepId === "report-skills")
          return {
            used: [],
            markdown: "",
            limitations: ["Серверный AWP не читает локальные навыки пользователя."],
          };
        try {
          return await this.agent.readWorkflow(
            context,
            prompt,
            options.schema,
            options.tools,
            signal,
            options.stepId,
          );
        } catch (cause) {
          signal.throwIfAborted();
          if (
            options.stepId === "check-pr-head" ||
            options.stepId === "pr-scope" ||
            options.stepId === "mcp-discovery"
          )
            throw cause;
          return null;
        }
      };
      const parallel = async (thunks: readonly (() => Promise<unknown>)[]) => {
        const results: unknown[] = new Array(thunks.length);
        let next = 0;
        const settled = await Promise.allSettled(
          [0, 1].map(async () => {
            while (next < thunks.length) {
              const index = next++;
              results[index] = await thunks[index]!();
            }
          }),
        );
        for (const result of settled) if (result.status === "rejected") throw result.reason;
        return results;
      };
      const raw: unknown = await NodeVM.runInNewContext(
        `(async () => {${source.replace(/^export const meta = /, "const meta = ")}\n})()`,
        {
          args: { url: snapshot.pr.url, headSha: input.headSha, format: "awp" },
          agent: step,
          parallel,
          phase: () => {},
        },
        { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } },
      );
      if (raw === "AWP_STALE_HEAD")
        throw new ProviderError({
          code: "STALE_HEAD",
          message: "HEAD PR изменился. Обновите данные и повторите ревью.",
        });
      const result = decode(raw);
      if (
        result.draft.headSha !== input.headSha ||
        result.draft.baseSha !== snapshot.baseSha ||
        result.draft.diffBaseSha !== snapshot.diffBaseSha ||
        result.freshness?.status !== "same" ||
        result.freshness.headSha !== input.headSha ||
        result.freshness.baseSha !== snapshot.baseSha ||
        result.draft.target.url !== snapshot.pr.url
      )
        throw new ProviderError({
          code: "STALE_HEAD",
          message: "Версия PR или базы изменилась либо не подтверждена. Нужен новый проход.",
        });
      if (
        new Set(snapshot.pr.files.map((f) => f.path)).size !== snapshot.pr.files.length ||
        result.files.length !== snapshot.pr.files.length ||
        new Set(result.files.map((f) => f.path)).size !== result.files.length ||
        result.files.some(
          (f) => !f.patchAvailable || !snapshot.pr.files.some((file) => file.path === f.path),
        )
      )
        throw new ProviderError({
          code: "INVALID_RESPONSE",
          message: "Список файлов ревью не соответствует полному diff PR.",
        });
      const findings = result.findings.filter((f) => f.changedLine && f.line > 0);
      for (const finding of findings)
        if (
          !snapshot.pr.files.some(
            (file) =>
              file.path === finding.file &&
              file.lines.some((line) => line.kind === "added" && line.newLine === finding.line),
          )
        )
          throw new ProviderError({
            code: "INVALID_RESPONSE",
            message: "Google Review вернул неподтверждённую позицию diff. Отчёт не принят.",
          });
      const report = decodeReport({
        prId: snapshot.pr.id,
        headSha: input.headSha,
        generatedAt: new Date().toISOString(),
        source: "google",
        what: `${result.draft.purpose.before} → ${result.draft.purpose.after}`,
        why: result.draft.purpose.userNeed,
        how: result.draft.purpose.implementation,
        blockers: result.findings.filter((f) => f.severity === "Required").map((f) => f.title),
        complete: result.draft.complete,
        limitations: result.draft.limitations,
        baseSha: snapshot.baseSha,
        diffBaseSha: snapshot.diffBaseSha,
        notes: result.findings
          .filter((f) => !findings.includes(f))
          .map((f) => `${f.title}: ${f.scenario} ${f.proof} ${f.impact} ${f.fix}`),
        findings: findings.map((f) => ({
          id: NodeCrypto.createHash("sha256")
            .update(JSON.stringify([input.headSha, f.file, f.line, f.title]))
            .digest("hex"),
          severity:
            f.severity === "Required"
              ? "blocker"
              : f.severity === "Optional"
                ? "warning"
                : "suggestion",
          file: f.file,
          line: f.line,
          title: f.title,
          body: `${f.scenario}\n${f.proof}\n${f.impact}`,
          suggestion: f.fix,
        })),
      });
      signal.throwIfAborted();
      const reportId = await this.reports.write(result.markdown, input.headSha, signal);
      const saved = { ...report, reportId };
      await this.storage.saveReview(
        {
          ...compactReview(saved, contextKey(context), snapshot.pr.repositoryUrl, "mcp"),
          report: saved,
        },
        signal,
      );
      return saved;
    } finally {
      this.running = false;
    }
  }
}
