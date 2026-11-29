import * as Schema from "effect/Schema";
import { IssueStatus, ProviderKind, PullRequest } from "../domain";

const Text = Schema.String.check(Schema.isMinLength(1));
const UtcTimestamp = Schema.String.check(
  Schema.makeFilter((value) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
    const parsed = new Date(value);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value)
    );
  }),
);
const PrState = Schema.Struct({
  state: PullRequest.fields.state,
  reviewState: PullRequest.fields.reviewState,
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
export interface StorageInfo {
  readonly schemaVersion: 1;
  readonly durable: boolean;
}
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
