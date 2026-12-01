import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
export const IssueStatus = Schema.Literals(["todo", "in_progress", "review", "done", "blocked"]);
export const ProviderKind = Schema.Literals(["mock", "mcp"]);

const Text = Schema.String.check(Schema.isMinLength(1));
export const UtcTimestamp = Schema.String.check(
  Schema.makeFilter((value) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
    const parsed = DateTime.make(value);
    return (
      Option.isSome(parsed) &&
      DateTime.formatIso(parsed.value) ===
        (value.length === 20 ? value.replace("Z", ".000Z") : value)
    );
  }),
);
export const CalendarDate = Schema.String.check(
  Schema.makeFilter((value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = DateTime.make(value + "T00:00:00Z");
    return Option.isSome(parsed) && DateTime.formatIsoDateUtc(parsed.value) === value;
  }),
);
export const PrState = Schema.Struct({
  state: Schema.Literals(["open", "draft", "merged", "closed"]),
  reviewState: Schema.Literals(["pending", "approved", "changes_requested"]),
});
const common = {
  schemaVersion: Schema.Literal(1),
  scope: Text,
  source: ProviderKind,
  sensitivity: Schema.Literals(["internal", "sensitive"]),
};
const event = {
  ...common,
  eventId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  entityId: Text,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
  observedAt: UtcTimestamp,
  occurredAt: Schema.NullOr(UtcTimestamp),
  evidence: Schema.optional(
    Schema.Struct({ kind: Schema.Literal("source_history"), eventId: Text }),
  ),
};
export const AwpEvent = Schema.Union([
  Schema.Struct({
    ...event,
    type: Schema.Literal("issue_status_changed"),
    from: IssueStatus,
    to: IssueStatus,
  }),
  Schema.Struct({ ...event, type: Schema.Literal("pr_state_changed"), from: PrState, to: PrState }),
]);
export type AwpEvent = typeof AwpEvent.Type;
export const ReviewFinding = Schema.Struct({
  id: Text,
  severity: Schema.Literals(["blocker", "warning", "suggestion"]),
  file: Text,
  line: Schema.Int.check(Schema.isGreaterThan(0)),
  title: Text,
  body: Text,
  suggestion: Text,
});
export type ReviewFinding = typeof ReviewFinding.Type;
export const ReviewReport = Schema.Struct({
  prId: Text,
  headSha: Text,
  generatedAt: UtcTimestamp,
  source: Schema.Literals(["mock", "google"]),
  what: Text,
  why: Text,
  how: Text,
  blockers: Schema.Array(Text),
  findings: Schema.Array(ReviewFinding),
  complete: Schema.optional(Schema.Boolean),
  limitations: Schema.optional(Schema.Array(Text)),
  notes: Schema.optional(Schema.Array(Text)),
  baseSha: Schema.optional(Text),
  diffBaseSha: Schema.optional(Text),
  reportId: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/))),
});
export type ReviewReport = typeof ReviewReport.Type;
export const ReviewArtifact = Schema.Struct({
  ...common,
  id: Text,
  prId: Text,
  repository: Text,
  headSha: Text,
  createdAt: UtcTimestamp,
  verdict: Schema.Literals(["blocked", "findings", "clear", "incomplete"]),
  findingsCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  blockersCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  summary: Text,
  report: Schema.optional(ReviewReport),
});
export type ReviewArtifact = typeof ReviewArtifact.Type;
export const Observation = Schema.Struct({
  scope: Text,
  source: ProviderKind,
  observedAt: UtcTimestamp,
  issues: Schema.Array(Schema.Struct({ entityId: Text, status: IssueStatus })),
  pullRequests: Schema.Array(Schema.Struct({ entityId: Text, ...PrState.fields })),
});
export type Observation = typeof Observation.Type;
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const StatusCounts = Schema.Struct({
  todo: Count,
  in_progress: Count,
  review: Count,
  done: Count,
  blocked: Count,
});
const ReleaseDaily = Schema.Struct({
  releaseId: Text,
  project: Text,
  name: Text,
  targetDate: Schema.NullOr(CalendarDate),
  total: Count,
  counts: StatusCounts,
  blockers: Count,
  unassigned: Count,
}).check(
  Schema.makeFilter(
    (value) =>
      Object.values(value.counts).reduce((a, b) => a + b, 0) === value.total &&
      value.blockers <= value.total &&
      value.unassigned <= value.total,
  ),
);
export const DailySnapshot = Schema.Struct({
  ...common,
  observedAt: UtcTimestamp,
  date: CalendarDate,
  releases: Schema.Array(ReleaseDaily),
  backlog: Schema.Struct({
    coverage: Schema.Literal("observed_todo"),
    observedIssueCount: Count,
    total: Count,
    unassigned: Count,
    byPriority: Schema.Struct({ critical: Count, high: Count, medium: Count, low: Count }),
  }).check(
    Schema.makeFilter(
      (value) =>
        Object.values(value.byPriority).reduce((a, b) => a + b, 0) === value.total &&
        value.total <= value.observedIssueCount &&
        value.unassigned <= value.total,
    ),
  ),
}).check(
  Schema.makeFilter(
    (value) =>
      value.date === value.observedAt.slice(0, 10) &&
      new Set(value.releases.map((r) => JSON.stringify([r.project, r.releaseId]))).size ===
        value.releases.length,
  ),
);
export type DailySnapshot = typeof DailySnapshot.Type;
export const HistoryRange = Schema.Struct({ from: UtcTimestamp, to: UtcTimestamp }).check(
  Schema.makeFilter(
    (value) =>
      Date.parse(value.from) < Date.parse(value.to) &&
      Date.parse(value.to) - Date.parse(value.from) <= 31 * 24 * 60 * 60_000,
  ),
);
export type HistoryRange = typeof HistoryRange.Type;
export const BackfillReceipt = Schema.Struct({
  ...common,
  ...HistoryRange.fields,
  completedAt: UtcTimestamp,
  eventCount: Count,
});
export type BackfillReceipt = typeof BackfillReceipt.Type;
export const HistoryImport = Schema.Struct({
  ...HistoryRange.fields,
  scope: Text,
  source: ProviderKind,
  completedAt: UtcTimestamp,
  events: Schema.Array(AwpEvent).check(Schema.isMaxLength(10_000)),
});
export type HistoryImport = typeof HistoryImport.Type;
export const StorageInfo = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  durable: Schema.Boolean,
});
export type StorageInfo = typeof StorageInfo.Type;
// Adapters initialize before access and commit each observation (baseline + events) atomically.
// Check AbortSignal immediately before commit; rejected operations must not change the baseline.
// Publication control records contain hashes and native receipts, never comment bodies.
export const PublicationRecord = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  scope: Text,
  repository: Text,
  prId: Text,
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  headSha: Text,
  baseSha: Text,
  actor: Text,
  kind: Schema.Literals(["approve", "request_changes", "comment"]),
  attemptedAt: UtcTimestamp,
  state: Schema.Literals(["attempted", "confirmed"]),
  nativeId: Schema.optional(Text),
  url: Schema.optional(Text),
  occurredAt: Schema.optional(UtcTimestamp),
});
export type PublicationRecord = typeof PublicationRecord.Type;

export interface AwpStorage {
  initialize(): Promise<StorageInfo>;
  savePublication(record: PublicationRecord): Promise<void>;
  listPublications(scope?: string): Promise<readonly PublicationRecord[]>;
  observe(observation: Observation, signal?: AbortSignal): Promise<void>;
  capture(observation: Observation, snapshot: DailySnapshot, signal?: AbortSignal): Promise<void>;
  listDailySnapshots(scope: string): Promise<readonly DailySnapshot[]>;
  importHistory(batch: HistoryImport, signal?: AbortSignal): Promise<void>;
  listBackfills(scope: string): Promise<readonly BackfillReceipt[]>;
  appendEvents(events: readonly AwpEvent[], signal?: AbortSignal): Promise<void>;
  listEvents(scope: string): Promise<readonly AwpEvent[]>;
  saveReview(artifact: ReviewArtifact, signal?: AbortSignal): Promise<void>;
  listReviews(scope: string): Promise<readonly ReviewArtifact[]>;
}

export const StorageCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("savePublication"), record: PublicationRecord }),
  Schema.Struct({ type: Schema.Literal("importHistory"), batch: HistoryImport }),
  Schema.Struct({
    type: Schema.Literal("capture"),
    observation: Observation,
    snapshot: DailySnapshot,
  }),
  Schema.Struct({ type: Schema.Literal("observe"), observation: Observation }),
  Schema.Struct({ type: Schema.Literal("appendEvents"), events: Schema.Array(AwpEvent) }),
  Schema.Struct({ type: Schema.Literal("saveReview"), artifact: ReviewArtifact }),
]);
export type StorageCommand = typeof StorageCommand.Type;
export const StorageMutation = Schema.Struct({
  requestId: Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/)),
  command: StorageCommand,
});
export type StorageMutation = typeof StorageMutation.Type;
export const StorageCall = Schema.Union([
  Schema.Struct({ method: Schema.Literal("listPublications"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("initialize") }),
  Schema.Struct({ method: Schema.Literal("listBackfills"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("listEvents"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("listDailySnapshots"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("listReviews"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("mutate"), mutation: StorageMutation }),
]);
export type StorageCall = typeof StorageCall.Type;
