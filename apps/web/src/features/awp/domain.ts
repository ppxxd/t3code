import * as Schema from "effect/Schema";

const Text = Schema.String.check(Schema.isMinLength(1));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Line = Schema.Int.check(Schema.isGreaterThan(0));
const Timestamp = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T/));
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
export const ProviderKind = Schema.Literals(["mock", "mcp"]);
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
  description: Text,
  author: Text,
  reviewers: Schema.Array(Text),
  state: Schema.Literals(["open", "draft", "merged", "closed"]),
  reviewState: Schema.Literals(["pending", "approved", "changes_requested"]),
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
export const IssueStatus = Schema.Literals(["todo", "in_progress", "review", "done", "blocked"]);
export type IssueStatus = typeof IssueStatus.Type;
export const JiraIssue = Schema.Struct({
  id: Text,
  key: Text,
  project: Text,
  board: Text,
  title: Text,
  status: IssueStatus,
  priority: Schema.Literals(["critical", "high", "medium", "low"]),
  assignee: Schema.NullOr(Text),
  fixVersion: Text,
  component: Text,
  dueDate: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  blockers: Schema.Array(Text),
  url: HttpsUrl,
});
export type JiraIssue = typeof JiraIssue.Type;
export const Release = Schema.Struct({
  id: Text,
  name: Text,
  project: Text,
  targetDate: Text,
  description: Text,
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
export const StatusCounts = Schema.Struct({
  todo: Count,
  in_progress: Count,
  review: Count,
  done: Count,
  blocked: Count,
});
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
export const ReviewFinding = Schema.Struct({
  id: Text,
  severity: Schema.Literals(["blocker", "warning", "suggestion"]),
  file: Text,
  line: Line,
  title: Text,
  body: Text,
  suggestion: Text,
});
export type ReviewFinding = typeof ReviewFinding.Type;
export const ReviewReport = Schema.Struct({
  prId: Text,
  headSha: Text,
  generatedAt: Timestamp,
  source: Schema.Literals(["mock", "google"]),
  what: Text,
  why: Text,
  how: Text,
  blockers: Schema.Array(Text),
  findings: Schema.Array(ReviewFinding),
});
export type ReviewReport = typeof ReviewReport.Type;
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
