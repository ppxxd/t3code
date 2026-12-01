import * as Schema from "effect/Schema";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  PublicationRecord,
  AwpEvent,
  Observation,
  ReviewArtifact,
  DailySnapshot,
  HistoryImport,
  HistoryRange,
  type BackfillReceipt,
  type AwpStorage,
  type StorageInfo,
} from "@t3tools/contracts/awp";

const decodePublication = Schema.decodeSync(PublicationRecord);
const decodeEvent = Schema.decodeUnknownSync(AwpEvent);
const decodeObservation = Schema.decodeUnknownSync(Observation);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeReview = Schema.decodeUnknownSync(ReviewArtifact);
const decodeImport = Schema.decodeUnknownSync(HistoryImport);
const decodeRange = Schema.decodeUnknownSync(HistoryRange);
const sameEvent = (a: AwpEvent, b: AwpEvent) =>
  JSON.stringify(a.evidence ? { ...a, observedAt: "" } : a) ===
  JSON.stringify(b.evidence ? { ...b, observedAt: "" } : b);
const decodeDaily = Schema.decodeUnknownSync(DailySnapshot);
const dailyContent = (snapshot: DailySnapshot) => JSON.stringify({ ...snapshot, observedAt: "" });
const digest = (value: unknown) =>
  bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(value))));
type Fact = { readonly value: string; readonly revision: number };

export class MemoryAwpStorage implements AwpStorage {
  private version = 0;
  private stateRevision = 0;
  private events = new Map<string, AwpEvent>();
  private readonly publications = new Map<string, PublicationRecord>();
  private readonly reviews = new Map<string, ReviewArtifact>();
  private readonly backfills = new Map<string, BackfillReceipt>();
  private daily = new Map<string, DailySnapshot>();
  private baselines = new Map<string, Map<string, Fact>>();

  get revision() {
    return this.stateRevision;
  }
  fork() {
    const copy = new MemoryAwpStorage();
    copy.version = this.version;
    for (const [key, value] of this.publications) copy.publications.set(key, value);
    copy.stateRevision = this.stateRevision;
    for (const [key, value] of this.backfills) copy.backfills.set(key, value);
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
      if (prior && !sameEvent(prior, e)) throw new Error("Conflicting AWP event ID");
      batch.set(e.eventId, e);
    }
    return decoded;
  }
  async importHistory(raw: HistoryImport, signal?: AbortSignal) {
    this.ready(signal);
    const batch = decodeImport(raw);
    decodeRange(batch);
    const from = Date.parse(batch.from),
      to = Date.parse(batch.to);
    if (
      to > Date.parse(batch.completedAt) ||
      batch.events.some(
        (e) =>
          e.scope !== batch.scope ||
          e.source !== batch.source ||
          !e.evidence ||
          !e.occurredAt ||
          e.observedAt !== batch.completedAt ||
          e.eventId !== digest([batch.scope, "source_history", e.entityId, e.evidence.eventId]) ||
          Date.parse(e.occurredAt) < from ||
          Date.parse(e.occurredAt) >= to,
      )
    )
      throw new Error("AWP history import does not match the completed interval");
    const events = this.validateEvents(batch.events);
    const ids = new Set(events.map((e) => e.eventId));
    if (
      [...this.events.values()].some(
        (e) =>
          e.scope === batch.scope &&
          e.evidence &&
          e.occurredAt &&
          Date.parse(e.occurredAt) >= from &&
          Date.parse(e.occurredAt) < to &&
          !ids.has(e.eventId),
      )
    )
      throw new Error("AWP history import omitted previously confirmed source events");
    const receipt: BackfillReceipt = {
      schemaVersion: 1,
      scope: batch.scope,
      source: batch.source,
      sensitivity: "internal",
      from: batch.from,
      to: batch.to,
      completedAt: batch.completedAt,
      eventCount: new Set(events.map((e) => e.eventId)).size,
    };
    const key = JSON.stringify([batch.scope, batch.from, batch.to]);
    this.ready(signal);
    const changed = events.some((e) => !this.events.has(e.eventId));
    if (!changed && this.backfills.get(key)?.eventCount === receipt.eventCount) return;
    for (const e of events) if (!this.events.has(e.eventId)) this.events.set(e.eventId, e);
    this.backfills.set(key, receipt);
    this.stateRevision++;
  }
  async listBackfills(scope: string) {
    this.ready();
    return structuredClone([...this.backfills.values()].filter((r) => r.scope === scope));
  }
  async appendEvents(raw: readonly AwpEvent[], signal?: AbortSignal) {
    this.ready(signal);
    const decoded = this.validateEvents(raw);
    if (decoded.some((e) => !this.events.has(e.eventId))) this.stateRevision++;
    for (const e of decoded) if (!this.events.has(e.eventId)) this.events.set(e.eventId, e);
  }
  async listEvents(scope: string) {
    this.ready();
    return structuredClone([...this.events.values()].filter((e) => e.scope === scope));
  }
  async savePublication(raw: PublicationRecord) {
    this.ready();
    const record = decodePublication(raw);
    const prior = this.publications.get(record.key);
    if (JSON.stringify(prior) === JSON.stringify(record)) return;
    if (record.state === "confirmed" && (!record.nativeId || !record.url || !record.occurredAt))
      throw new Error("Unconfirmed AWP publication receipt");
    if (
      prior &&
      (prior.state === "confirmed" ||
        record.state !== "confirmed" ||
        JSON.stringify({ ...prior, state: "attempted" }) !==
          JSON.stringify({
            ...record,
            state: "attempted",
            nativeId: undefined,
            url: undefined,
            occurredAt: undefined,
          }))
    )
      throw new Error("Conflicting AWP publication record");
    this.publications.set(record.key, record);
    this.stateRevision++;
  }
  async listPublications(scope?: string) {
    this.ready();
    return structuredClone(
      [...this.publications.values()].filter((r) => scope === undefined || r.scope === scope),
    );
  }
  async saveReview(raw: ReviewArtifact, signal?: AbortSignal) {
    this.ready(signal);
    const review = decodeReview(raw);
    if (
      review.report &&
      (review.report.prId !== review.prId ||
        review.report.headSha !== review.headSha ||
        review.report.generatedAt !== review.createdAt ||
        review.report.source !== (review.source === "mock" ? "mock" : "google"))
    )
      throw new Error("Conflicting AWP stored review report");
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
