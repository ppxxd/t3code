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
export const ReviewArtifact = Schema.Struct({
  ...common,
  id: Text,
  prId: Text,
  repository: Text,
  headSha: Text,
  createdAt: UtcTimestamp,
  verdict: Schema.Literals(["blocked", "findings", "clear"]),
  findingsCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  blockersCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  summary: Text,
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
export const StorageInfo = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  durable: Schema.Boolean,
});
export type StorageInfo = typeof StorageInfo.Type;
// Adapters initialize before access and commit each observation (baseline + events) atomically.
// Check AbortSignal immediately before commit; rejected operations must not change the baseline.
export interface AwpStorage {
  initialize(): Promise<StorageInfo>;
  observe(observation: Observation, signal?: AbortSignal): Promise<void>;
  appendEvents(events: readonly AwpEvent[], signal?: AbortSignal): Promise<void>;
  listEvents(scope: string): Promise<readonly AwpEvent[]>;
  saveReview(artifact: ReviewArtifact, signal?: AbortSignal): Promise<void>;
  listReviews(scope: string): Promise<readonly ReviewArtifact[]>;
}

export const StorageCommand = Schema.Union([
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
  Schema.Struct({ method: Schema.Literal("initialize") }),
  Schema.Struct({ method: Schema.Literal("listEvents"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("listReviews"), scope: Text }),
  Schema.Struct({ method: Schema.Literal("mutate"), mutation: StorageMutation }),
]);
export type StorageCall = typeof StorageCall.Type;
