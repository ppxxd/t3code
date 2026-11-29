import * as Schema from "effect/Schema";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  AwpEvent,
  Observation,
  ReviewArtifact,
  type AwpStorage,
  type StorageInfo,
} from "./contracts";

const decodeEvent = Schema.decodeUnknownSync(AwpEvent);
const decodeObservation = Schema.decodeUnknownSync(Observation);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeReview = Schema.decodeUnknownSync(ReviewArtifact);
const digest = (value: unknown) =>
  bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(value))));
type Fact = { readonly value: string; readonly revision: number };

export class MemoryAwpStorage implements AwpStorage {
  private version = 0;
  private readonly events = new Map<string, AwpEvent>();
  private readonly reviews = new Map<string, ReviewArtifact>();
  private readonly baselines = new Map<string, Map<string, Fact>>();

  async initialize(): Promise<StorageInfo> {
    this.version = 1;
    return { schemaVersion: 1, durable: false };
  }
  private ready(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.version !== 1) throw new Error("AWP storage is not initialized");
  }
  async observe(raw: Observation, signal?: AbortSignal) {
    this.ready(signal);
    const input = decodeObservation(raw);
    const previous = this.baselines.get(input.scope) ?? new Map<string, Fact>();
    const next = new Map<string, Fact>();
    const events: AwpEvent[] = [];
    const add = (type: AwpEvent["type"], entityId: string, value: string) => {
      const key = JSON.stringify([type, entityId]);
      const duplicate = next.get(key);
      if (duplicate && duplicate.value !== value) throw new Error("Conflicting AWP observation");
      if (duplicate) return;
      const before = previous.get(key);
      const revision = (before?.revision ?? 0) + (before && before.value !== value ? 1 : 0);
      next.set(key, { value, revision });
      if (!before || before.value === value) return;
      const base = {
        schemaVersion: 1 as const,
        scope: input.scope,
        source: input.source,
        sensitivity: "internal" as const,
        entityId,
        revision,
        observedAt: input.observedAt,
        occurredAt: null,
        eventId: digest([input.scope, type, entityId, revision, before.value, value]),
      };
      events.push(
        decodeEvent({
          ...base,
          type,
          from: JSON.parse(before.value) as unknown,
          to: JSON.parse(value) as unknown,
        }),
      );
    };
    for (const issue of input.issues)
      add("issue_status_changed", issue.entityId, JSON.stringify(issue.status));
    for (const pr of input.pullRequests)
      add(
        "pr_state_changed",
        pr.entityId,
        JSON.stringify({ state: pr.state, reviewState: pr.reviewState }),
      );
    const validated = this.validateEvents(events);
    this.ready(signal);
    for (const e of validated) this.events.set(e.eventId, e);
    // Keep last known facts for entities absent from a partial/live list; absence is not closure.
    this.baselines.set(input.scope, new Map([...previous, ...next]));
  }
  private validateEvents(raw: readonly AwpEvent[]) {
    const decoded = decodeEvents(raw);
    const batch = new Map<string, AwpEvent>();
    for (const e of decoded) {
      const prior = batch.get(e.eventId) ?? this.events.get(e.eventId);
      if (prior && JSON.stringify(prior) !== JSON.stringify(e))
        throw new Error("Conflicting AWP event ID");
      batch.set(e.eventId, e);
    }
    return decoded;
  }
  async appendEvents(raw: readonly AwpEvent[], signal?: AbortSignal) {
    this.ready(signal);
    const decoded = this.validateEvents(raw);
    for (const e of decoded) this.events.set(e.eventId, e);
  }
  async listEvents(scope: string) {
    this.ready();
    return structuredClone([...this.events.values()].filter((e) => e.scope === scope));
  }
  async saveReview(raw: ReviewArtifact, signal?: AbortSignal) {
    this.ready(signal);
    const review = decodeReview(raw);
    this.reviews.set(JSON.stringify([review.scope, review.id]), review);
  }
  async listReviews(scope: string) {
    this.ready();
    return structuredClone([...this.reviews.values()].filter((r) => r.scope === scope));
  }
}
