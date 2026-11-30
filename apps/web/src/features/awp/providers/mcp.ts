import {
  ProviderError,
  type CommentInput,
  type Settings,
  type HistoryPageInput,
  type PullRequest,
} from "../domain";
import {
  buildAgentRequest,
  parseAgentResponse,
  type AgentMethod,
  type AgentTransport,
  type AgentResponses,
} from "@t3tools/shared/awpAgent";
export {
  buildAgentRequest,
  parseAgentResponse,
  responses,
  type AgentMethod,
  type AgentRequest,
  type AgentTransport,
} from "@t3tools/shared/awpAgent";
import type {
  DataProvider,
  DecisionInput,
  RequestOptions,
  ReviewInput,
  CodeReviewTool,
} from "./contracts";
export class McpAgentProvider implements DataProvider {
  constructor(
    private readonly settings: Settings,
    private readonly transport?: AgentTransport,
    private readonly reviewTool?: CodeReviewTool,
  ) {}
  private async call<K extends AgentMethod>(
    method: K,
    input: unknown,
    options?: RequestOptions,
  ): Promise<AgentResponses[K]> {
    options?.signal?.throwIfAborted();
    if (!this.transport)
      throw new ProviderError({
        code: "NOT_CONFIGURED",
        message:
          "MCP ещё не подключён: не передан серверный транспорт GigaCode. Для демо выберите Mock в Settings.",
      });
    const raw = await this.transport.execute(
      buildAgentRequest(method, this.settings, input),
      options,
    );
    options?.signal?.throwIfAborted();
    return parseAgentResponse(method, raw);
  }
  getHistory(input: HistoryPageInput, options?: RequestOptions) {
    return this.call("getHistory", input, options);
  }
  getPullRequests(options?: RequestOptions) {
    return this.call("getPullRequests", null, options);
  }
  getMyJiraIssues(options?: RequestOptions) {
    return this.call("getMyJiraIssues", null, options);
  }
  getTeamActivity(options?: RequestOptions) {
    return this.call("getTeamActivity", null, options);
  }
  getReleaseSummary(options?: RequestOptions) {
    return this.call("getReleaseSummary", null, options);
  }
  async runCodeReview(input: ReviewInput & { readonly pr: PullRequest }, options?: RequestOptions) {
    if (!this.reviewTool)
      throw new ProviderError({
        code: "NOT_CONFIGURED",
        message: "Серверный Google Review не настроен.",
      });
    const report = await this.reviewTool.run(input.pr, options);
    if (report.prId !== input.prId || report.headSha !== input.headSha)
      throw new ProviderError({
        code: "STALE_HEAD",
        message: "Агент вернул отчёт для другой версии PR.",
      });
    if (report.source !== "google")
      throw new ProviderError({
        code: "INVALID_RESPONSE",
        message: "Агент вернул отчёт с неверным источником.",
      });
    return report;
  }
  private async action(
    method: "approvePR" | "commentOnPR",
    input: DecisionInput | CommentInput,
    options?: RequestOptions,
  ) {
    const receipt = await this.call(method, input, options);
    const kind = "decision" in input ? input.decision : "comment";
    if (
      receipt.prId !== input.prId ||
      receipt.headSha !== input.headSha ||
      receipt.kind !== kind ||
      receipt.source !== "mcp" ||
      receipt.body !== input.body ||
      ("inline" in input
        ? receipt.inline?.file !== input.inline?.file ||
          receipt.inline?.line !== input.inline?.line ||
          receipt.inline?.side !== input.inline?.side
        : receipt.inline !== null)
    )
      throw new ProviderError({
        code: "INVALID_RESPONSE",
        message: "Подтверждение агента не соответствует запрошенному действию.",
      });
    return receipt;
  }
  approvePR(input: DecisionInput, options?: RequestOptions) {
    return this.action("approvePR", input, options);
  }
  commentOnPR(input: CommentInput, options?: RequestOptions) {
    return this.action("commentOnPR", input, options);
  }
}
