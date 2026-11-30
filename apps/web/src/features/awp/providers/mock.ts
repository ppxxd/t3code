import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  ActionReceipt,
  CommentInput,
  ReviewReport,
  type PullRequest,
  type Settings,
  type HistoryPageInput,
  type HistoryPage,
  type SourceTransition,
} from "../domain";
import { createFixtures } from "../fixtures";
import { mapRelease, mapTeam, scopeData } from "../mapping";
import { MockCodeReviewTool } from "./codeReview";
import {
  ProviderError,
  validateReviewTarget,
  type CodeReviewTool,
  type DataProvider,
  type DecisionInput,
  type RequestOptions,
  type ReviewInput,
} from "./contracts";

const decodeReviewReport = Schema.decodeSync(ReviewReport);
const decodeCommentInput = Schema.decodeSync(CommentInput);
const decodeActionReceipt = Schema.decodeSync(ActionReceipt);

export class MockProvider implements DataProvider {
  private readonly data: ReturnType<typeof createFixtures>;
  private readonly receipts: ActionReceipt[];
  constructor(
    private readonly settings: Settings,
    receipts: readonly ActionReceipt[] = [],
    private readonly reviewTool: CodeReviewTool = new MockCodeReviewTool(),
    private readonly latency = 450,
    now = Date.now(),
  ) {
    this.data = createFixtures(settings, now);
    this.receipts = receipts.filter((r) => r.source === "mock");
  }
  private async ready(options?: RequestOptions) {
    const signal = options?.signal;
    signal?.throwIfAborted();
    if (this.latency)
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(signal?.reason);
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", abort);
          resolve();
        }, this.latency);
        signal?.addEventListener("abort", abort, { once: true });
      });
    signal?.throwIfAborted();
    if (this.settings.mockFailure)
      throw new ProviderError({
        code: "MOCK_FAILURE",
        message:
          "Демонстрационная ошибка провайдера. Выключите симуляцию ошибки в Settings и повторите Refresh.",
      });
  }
  private scoped() {
    const prs = this.data.pullRequests.map((pr) => {
      const actions = this.receipts.filter((r) => r.prId === pr.id && r.headSha === pr.headSha);
      const decision = actions.filter((r) => r.kind !== "comment").at(-1);
      return {
        ...pr,
        commentCount: pr.commentCount + actions.filter((r) => r.kind === "comment").length,
        reviewState: decision
          ? decision.kind === "approve"
            ? ("approved" as const)
            : ("changes_requested" as const)
          : pr.reviewState,
        lastReviewedAt: decision?.createdAt ?? pr.lastReviewedAt,
      };
    });
    return scopeData(this.settings, prs, this.data.issues);
  }
  private target(input: ReviewInput): PullRequest {
    const pr = this.scoped().pullRequests.find((p) => p.id === input.prId);
    if (!pr)
      throw new ProviderError({
        code: "INVALID_ACTION",
        message: "PR не найден в отслеживаемых репозиториях.",
      });
    validateReviewTarget(pr, input.headSha);
    return pr;
  }
  async getHistory(input: HistoryPageInput, options?: RequestOptions): Promise<HistoryPage> {
    await this.ready(options);
    const { issues, pullRequests } = this.scoped();
    const issue = issues[0],
      pr = pullRequests[0];
    const facts: SourceTransition[] = [];
    if (issue)
      facts.push({
        system: "jira",
        sourceEventId: "mock-changelog-1",
        revision: 1,
        occurredAt: "2026-11-23T10:00:00.000Z",
        key: issue.key,
        project: issue.project,
        board: issue.board,
        url: issue.url,
        from: "todo",
        to: "in_progress",
      });
    if (pr)
      facts.push({
        system: "git",
        sourceEventId: "mock-pr-event-1",
        revision: 1,
        occurredAt: "2026-11-25T10:00:00.000Z",
        repositoryUrl: pr.repositoryUrl,
        number: pr.number,
        url: pr.url,
        from: { state: "draft", reviewState: "pending" },
        to: { state: "open", reviewState: "pending" },
      });
    const matching = facts.filter(
      (e) =>
        Date.parse(e.occurredAt) >= Date.parse(input.range.from) &&
        Date.parse(e.occurredAt) < Date.parse(input.range.to),
    );
    const offset = input.cursor === null ? 0 : input.cursor === "mock:1" ? 1 : -1;
    if (offset < 0)
      throw new ProviderError({ code: "INVALID_RESPONSE", message: "Некорректный курсор Mock." });
    const nextCursor = offset + 1 < matching.length ? "mock:1" : null;
    return {
      ...input.range,
      cursor: input.cursor,
      nextCursor,
      complete: nextCursor === null,
      events: matching.slice(offset, offset + 1),
    };
  }
  async getPullRequests(options?: RequestOptions) {
    await this.ready(options);
    return this.scoped().pullRequests;
  }
  async getMyJiraIssues(options?: RequestOptions) {
    await this.ready(options);
    return this.scoped().issues.filter((i) => i.assignee === this.settings.jiraLogin);
  }
  async getTeamActivity(options?: RequestOptions) {
    await this.ready(options);
    const { issues, pullRequests } = this.scoped();
    return mapTeam(this.settings, issues, pullRequests);
  }
  async getReleaseSummary(options?: RequestOptions) {
    await this.ready(options);
    return this.data.releases
      .filter((r) => this.settings.jiraProjects.includes(r.project))
      .map((r) => mapRelease(r, this.scoped().issues, this.settings.team));
  }
  async runCodeReview(input: ReviewInput, options?: RequestOptions) {
    await this.ready(options);
    const report = await this.reviewTool.run(this.target(input), options);
    const valid = decodeReviewReport(report);
    if (valid.prId !== input.prId || valid.headSha !== input.headSha)
      throw new ProviderError({
        code: "STALE_HEAD",
        message: "Отчёт относится к другой версии PR.",
      });
    return valid;
  }
  async approvePR(input: DecisionInput, options?: RequestOptions) {
    await this.ready(options);
    this.target(input);
    if (input.decision === "request_changes" && !input.body.trim())
      throw new ProviderError({
        code: "INVALID_ACTION",
        message: "Укажите причину запроса изменений.",
      });
    return this.record({ ...input, kind: input.decision, inline: null });
  }
  async commentOnPR(raw: CommentInput, options?: RequestOptions) {
    await this.ready(options);
    const input = decodeCommentInput(raw);
    const pr = this.target(input);
    if (!input.body.trim())
      throw new ProviderError({
        code: "INVALID_ACTION",
        message: "Комментарий не может быть пустым.",
      });
    if (
      input.inline &&
      !pr.files.some(
        (f) =>
          f.path === input.inline!.file &&
          f.lines.some((l) => l.newLine === input.inline!.line && l.kind !== "removed"),
      )
    ) {
      throw new ProviderError({
        code: "INVALID_ACTION",
        message: "Строка отсутствует в новой версии диффа.",
      });
    }
    return this.record({ ...input, kind: "comment" });
  }
  private record(input: Omit<ActionReceipt, "id" | "createdAt" | "source">) {
    const receipt = decodeActionReceipt({
      ...input,
      id: SecureRandom.uuidV4Unsafe(),
      source: "mock",
      createdAt: new Date().toISOString(),
    });
    this.receipts.push(receipt);
    return receipt;
  }
}
