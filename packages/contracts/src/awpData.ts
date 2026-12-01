import * as Schema from "effect/Schema";
import {
  ProviderKind,
  IssueStatus,
  PrState,
  UtcTimestamp,
  CalendarDate,
  StatusCounts,
  HistoryRange,
} from "./awp.ts";
export { ProviderKind, IssueStatus, StatusCounts };

const Text = Schema.String.check(Schema.isMinLength(1));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Line = Schema.Int.check(Schema.isGreaterThan(0));
const Timestamp = UtcTimestamp;
export const HttpsUrl = Schema.String.check(
  Schema.makeFilter(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
      } catch {
        return false;
      }
    },
    { toJsonSchema: () => [{ type: "string", format: "uri", pattern: "^https://" }, true] },
  ),
);
export type ProviderKind = typeof ProviderKind.Type;
export const TeamMember = Schema.Struct({
  id: Text,
  name: Text,
  gitLogin: Text,
  jiraLogin: Text,
  role: Text,
});
export type TeamMember = typeof TeamMember.Type;
export const Settings = Schema.Struct({
  repositories: Schema.Array(HttpsUrl),
  jiraUrl: HttpsUrl,
  jiraProjects: Schema.Array(Text),
  jiraBoards: Schema.Array(Text),
  gitLogin: Text,
  jiraLogin: Text,
  team: Schema.Array(TeamMember),
  provider: ProviderKind,
  mockFailure: Schema.Boolean,
});
export type Settings = typeof Settings.Type;
export const DiffLine = Schema.Struct({
  kind: Schema.Literals(["context", "added", "removed"]),
  oldLine: Schema.NullOr(Line),
  newLine: Schema.NullOr(Line),
  text: Schema.String,
});
export const ChangedFile = Schema.Struct({
  path: Text,
  additions: Count,
  deletions: Count,
  lines: Schema.Array(DiffLine),
});
export const PullRequest = Schema.Struct({
  id: Text,
  number: Line,
  repositoryUrl: HttpsUrl,
  repository: Text,
  url: HttpsUrl,
  title: Text,
  description: Schema.String,
  author: Text,
  reviewers: Schema.Array(Text),
  state: PrState.fields.state,
  reviewState: PrState.fields.reviewState,
  ci: Schema.Literals(["passed", "failed", "running", "pending"]),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastReviewedAt: Schema.NullOr(Timestamp),
  additions: Count,
  deletions: Count,
  commentCount: Count,
  headSha: Text,
  files: Schema.Array(ChangedFile),
});
export type PullRequest = typeof PullRequest.Type;
export type IssueStatus = typeof IssueStatus.Type;
export const JiraIssue = Schema.Struct({
  id: Text,
  key: Text,
  project: Text,
  board: Schema.NullOr(Text),
  title: Text,
  status: IssueStatus,
  priority: Schema.Literals(["critical", "high", "medium", "low"]),
  assignee: Schema.NullOr(Text),
  fixVersion: Schema.NullOr(Text),
  component: Schema.NullOr(Text),
  dueDate: Schema.NullOr(CalendarDate),
  blockers: Schema.Array(Text),
  url: HttpsUrl,
});
export type JiraIssue = typeof JiraIssue.Type;
export const Release = Schema.Struct({
  id: Text,
  name: Text,
  project: Text,
  targetDate: Schema.NullOr(CalendarDate),
  description: Schema.String,
});
export type Release = typeof Release.Type;
export const TeamActivity = Schema.Struct({
  member: TeamMember,
  issues: Schema.Array(JiraIssue),
  pullRequests: Schema.Array(PullRequest),
  summary: Text,
  summarySource: Schema.Literals(["mock", "agent"]),
});
export type TeamActivity = typeof TeamActivity.Type;
export const ReleaseSummary = Schema.Struct({
  release: Release,
  issues: Schema.Array(JiraIssue),
  total: Count,
  counts: StatusCounts,
  progress: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  blockers: Schema.Array(JiraIssue),
  unassigned: Schema.Array(JiraIssue),
  risks: Schema.Array(Text),
  byPerson: Schema.Array(Schema.Struct({ label: Text, total: Count, done: Count, blocked: Count })),
  byComponent: Schema.Array(
    Schema.Struct({ label: Text, total: Count, done: Count, blocked: Count }),
  ),
});
export type ReleaseSummary = typeof ReleaseSummary.Type;
export { ReviewFinding, ReviewReport } from "./awp.ts";
export const ReviewDecision = Schema.Literals(["approve", "request_changes"]);
export type ReviewDecision = typeof ReviewDecision.Type;
export const CommentInput = Schema.Struct({
  prId: Text,
  headSha: Text,
  body: Text,
  inline: Schema.NullOr(Schema.Struct({ file: Text, line: Line, side: Schema.Literal("RIGHT") })),
});
export type CommentInput = typeof CommentInput.Type;
export const ActionReceipt = Schema.Struct({
  id: Text,
  prId: Text,
  headSha: Text,
  kind: Schema.Literals(["approve", "request_changes", "comment"]),
  body: Schema.String,
  inline: CommentInput.fields.inline,
  createdAt: Timestamp,
  source: ProviderKind,
  url: Schema.optional(HttpsUrl),
});
export type ActionReceipt = typeof ActionReceipt.Type;
export const Snapshot = Schema.Struct({
  pullRequests: Schema.Array(PullRequest),
  myIssues: Schema.Array(JiraIssue),
  team: Schema.Array(TeamActivity),
  releases: Schema.Array(ReleaseSummary),
  updatedAt: Timestamp,
});
export type Snapshot = typeof Snapshot.Type;

export class ProviderError extends Schema.TaggedError<ProviderError>()("AwpProviderError", {
  code: Schema.Literals([
    "NOT_CONFIGURED",
    "MOCK_FAILURE",
    "INVALID_RESPONSE",
    "STALE_HEAD",
    "INVALID_ACTION",
    "CLI_NOT_CONFIGURED",
    "CLI_UNAVAILABLE",
    "CLI_UNSUPPORTED",
    "CLI_TIMEOUT",
    "CLI_FAILURE",
    "CLI_RESPONSE_LIMIT",
    "CLI_BUSY",
    "READ_ONLY",
  ]),
  message: Schema.String,
}) {}

const HistoryFact = {
  sourceEventId: Text,
  occurredAt: UtcTimestamp,
  revision: Line,
};
export const SourceTransition = Schema.Union([
  Schema.Struct({
    ...HistoryFact,
    system: Schema.Literal("jira"),
    key: Text,
    project: Text,
    board: Schema.NullOr(Text),
    url: HttpsUrl,
    from: IssueStatus,
    to: IssueStatus,
  }),
  Schema.Struct({
    ...HistoryFact,
    system: Schema.Literal("git"),
    repositoryUrl: HttpsUrl,
    number: Line,
    url: HttpsUrl,
    from: PrState,
    to: PrState,
  }),
]);
export type SourceTransition = typeof SourceTransition.Type;
export const ReviewInput = Schema.Struct({
  prId: Text,
  repositoryUrl: HttpsUrl,
  number: Line,
  headSha: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40,64}$/i)),
});
export type ReviewInput = typeof ReviewInput.Type;
export const PublicationInput = Schema.Struct({
  ...ReviewInput.fields,
  kind: Schema.Literals(["approve", "request_changes", "comment"]),
  body: Schema.String.check(Schema.isMaxLength(20000)),
});
export type PublicationInput = typeof PublicationInput.Type;
export const PublicationPreview = Schema.Struct({
  token: Text,
  expiresAt: Timestamp,
  input: Schema.Struct({ ...PublicationInput.fields, body: Schema.String }),
  baseSha: Text,
  actor: Text,
  url: HttpsUrl,
});
export type PublicationPreview = typeof PublicationPreview.Type;
export const PublicationCall = Schema.Union([
  Schema.Struct({ method: Schema.Literal("prepare"), context: Settings, input: PublicationInput }),
  Schema.Struct({ method: Schema.Literal("confirm"), token: Text }),
]);
export const ReviewCall = Schema.Struct({ context: Settings, input: ReviewInput });
export const ReviewTarget = Schema.Struct({
  pr: PullRequest,
  completeDiff: Schema.Boolean,
  baseSha: Text,
  diffBaseSha: Text,
});
export type ReviewTarget = typeof ReviewTarget.Type;
export const HistoryPageInput = Schema.Struct({ range: HistoryRange, cursor: Schema.NullOr(Text) });
export type HistoryPageInput = typeof HistoryPageInput.Type;
export const HistoryPage = Schema.Struct({
  ...HistoryRange.fields,
  cursor: Schema.NullOr(Text),
  nextCursor: Schema.NullOr(Text),
  complete: Schema.Boolean,
  events: Schema.Array(SourceTransition).check(Schema.isMaxLength(200)),
});
export type HistoryPage = typeof HistoryPage.Type;
export const AgentReadMethod = Schema.Literals([
  "getReviewTarget",
  "getHistory",
  "getPullRequests",
  "getMyJiraIssues",
  "getTeamActivity",
  "getReleaseSummary",
]);
export type AgentReadMethod = typeof AgentReadMethod.Type;
export const AgentReadCall = Schema.Union([
  Schema.Struct({
    method: Schema.Literals([
      "getPullRequests",
      "getMyJiraIssues",
      "getTeamActivity",
      "getReleaseSummary",
    ]),
    context: Settings,
  }),
  Schema.Struct({
    method: Schema.Literal("getReviewTarget"),
    context: Settings,
    input: ReviewInput,
  }),
  Schema.Struct({
    method: Schema.Literal("getHistory"),
    context: Settings,
    input: HistoryPageInput,
  }),
]);
export type AgentReadCall = typeof AgentReadCall.Type;
export const AgentStatus = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  state: Schema.Literals([
    "not_configured",
    "invalid_config",
    "unavailable",
    "unsupported",
    "configured",
  ]),
  version: Schema.NullOr(Schema.String),
  readOnly: Schema.Literal(true),
  message: Schema.String,
});
export type AgentStatus = typeof AgentStatus.Type;
