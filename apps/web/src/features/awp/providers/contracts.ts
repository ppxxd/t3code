import type {
  ActionReceipt,
  CommentInput,
  JiraIssue,
  PullRequest,
  ReleaseSummary,
  ReviewDecision,
  ReviewReport,
  TeamActivity,
  HistoryPage,
  HistoryPageInput,
} from "../domain";

export interface RequestOptions {
  readonly signal?: AbortSignal;
}
export interface ReviewInput {
  readonly prId: string;
  readonly headSha: string;
}
export interface DecisionInput extends ReviewInput {
  readonly decision: ReviewDecision;
  readonly body: string;
}
export interface DataProvider {
  getHistory(input: HistoryPageInput, options?: RequestOptions): Promise<HistoryPage>;
  getPullRequests(options?: RequestOptions): Promise<readonly PullRequest[]>;
  getMyJiraIssues(options?: RequestOptions): Promise<readonly JiraIssue[]>;
  getTeamActivity(options?: RequestOptions): Promise<readonly TeamActivity[]>;
  getReleaseSummary(options?: RequestOptions): Promise<readonly ReleaseSummary[]>;
  runCodeReview(
    input: ReviewInput & { readonly pr: PullRequest },
    options?: RequestOptions,
  ): Promise<ReviewReport>;
  approvePR(input: DecisionInput, options?: RequestOptions): Promise<ActionReceipt>;
  commentOnPR(input: CommentInput, options?: RequestOptions): Promise<ActionReceipt>;
}
export interface CodeReviewTool {
  run(pr: PullRequest, options?: RequestOptions): Promise<ReviewReport>;
}
export { ProviderError } from "@t3tools/contracts/awpData";
import { ProviderError } from "@t3tools/contracts/awpData";
export function validateReviewTarget(pr: PullRequest, headSha: string) {
  if (pr.headSha !== headSha)
    throw new ProviderError({
      code: "STALE_HEAD",
      message: "Версия PR изменилась. Обновите данные и запустите ревью заново.",
    });
  if (pr.state !== "open")
    throw new ProviderError({
      code: "INVALID_ACTION",
      message: "Действия доступны только для открытого PR, готового к ревью.",
    });
}
