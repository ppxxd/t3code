import * as Schema from "effect/Schema";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  AwpEvent,
  Observation,
  ReviewArtifact,
  DailySnapshot,
  type AwpStorage,
  type StorageInfo,
} from "@t3tools/contracts/awp";

const decodeEvent = Schema.decodeUnknownSync(AwpEvent);
const decodeObservation = Schema.decodeUnknownSync(Observation);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeReview = Schema.decodeUnknownSync(ReviewArtifact);
const decodeDaily = Schema.decodeUnknownSync(DailySnapshot);
const dailyContent = (snapshot: DailySnapshot) => JSON.stringify({ ...snapshot, observedAt: "" });
const digest = (value: unknown) =>
  bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(value))));
type Fact = { readonly value: string; readonly revision: number };

export class MemoryAwpStorage implements AwpStorage {
  private version = 0;
  private stateRevision = 0;
  private events = new Map<string, AwpEvent>();
  private readonly reviews = new Map<string, ReviewArtifact>();
  private daily = new Map<string, DailySnapshot>();
  private baselines = new Map<string, Map<string, Fact>>();

  get revision() {
    return this.stateRevision;
  }
  fork() {
    const copy = new MemoryAwpStorage();
    copy.version = this.version;
    copy.stateRevision = this.stateRevision;
    for (const [key, value] of this.daily) copy.daily.set(key, value);
    for (const [key, value] of this.events) copy.events.set(key, value);
    for (const [key, value] of this.reviews) copy.reviews.set(key, value);
    for (const [key, value] of this.baselines) copy.baselines.set(key, value);
    return copy;
  }
  async initialize(): Promise<StorageInfo> {
    this.version = 1;
    return { schemaVersion: 1, durable: false };
  }
  private ready(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.version !== 1) throw new Error("AWP storage is not initialized");
  }
  observationDelta(raw: Observation): Observation {
    const input = decodeObservation(raw);
    const baseline = this.baselines.get(input.scope);
    return {
      ...input,
      issues: input.issues.filter(
        (issue) =>
          baseline?.get(JSON.stringify(["issue_status_changed", issue.entityId]))?.value !==
          JSON.stringify(issue.status),
      ),
      pullRequests: input.pullRequests.filter(
        (pr) =>
          baseline?.get(JSON.stringify(["pr_state_changed", pr.entityId]))?.value !==
          JSON.stringify({ state: pr.state, reviewState: pr.reviewState }),
      ),
    };
  }
  async observe(raw: Observation, signal?: AbortSignal) {
    this.observeNow(raw, signal);
  }
  private observeNow(raw: Observation, signal?: AbortSignal) {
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
    if (![...next].some(([key, fact]) => previous.get(key)?.value !== fact.value)) return;
    this.stateRevision++;
    for (const e of validated) this.events.set(e.eventId, e);
    // Keep last known facts for entities absent from a partial/live list; absence is not closure.
    this.baselines.set(input.scope, new Map([...previous, ...next]));
  }
  async capture(observation: Observation, raw: DailySnapshot, signal?: AbortSignal) {
    this.ready(signal);
    const snapshot = decodeDaily(raw);
    if (
      snapshot.scope !== observation.scope ||
      snapshot.source !== observation.source ||
      snapshot.observedAt !== observation.observedAt
    )
      throw new Error("Conflicting AWP daily observation");
    const next = this.fork();
    next.observeNow(observation, signal);
    const key = JSON.stringify([snapshot.scope, snapshot.date]);
    const previous = next.daily.get(key);
    if (previous && Date.parse(snapshot.observedAt) < Date.parse(previous.observedAt))
      throw new Error("AWP daily observation is older than the saved snapshot");
    if (!previous || dailyContent(previous) !== dailyContent(snapshot)) {
      next.daily.set(key, snapshot);
      next.stateRevision++;
    }
    this.ready(signal);
    this.events = next.events;
    this.baselines = next.baselines;
    this.daily = next.daily;
    this.stateRevision = next.stateRevision;
  }
  async listDailySnapshots(scope: string) {
    this.ready();
    return structuredClone(
      [...this.daily.values()]
        .filter((s) => s.scope === scope)
        .sort((a, b) => a.date.localeCompare(b.date)),
    );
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
    if (decoded.some((e) => !this.events.has(e.eventId))) this.stateRevision++;
    for (const e of decoded) this.events.set(e.eventId, e);
  }
  async listEvents(scope: string) {
    this.ready();
    return structuredClone([...this.events.values()].filter((e) => e.scope === scope));
  }
  async saveReview(raw: ReviewArtifact, signal?: AbortSignal) {
    this.ready(signal);
    const review = decodeReview(raw);
    const key = JSON.stringify([review.scope, review.id]);
    if (JSON.stringify(this.reviews.get(key)) === JSON.stringify(review)) return;
    this.stateRevision++;
    this.reviews.set(key, review);
  }
  async listReviews(scope: string) {
    this.ready();
    return structuredClone([...this.reviews.values()].filter((r) => r.scope === scope));
  }
}
