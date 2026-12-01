import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import {
  PublicationRecord,
  AwpEvent,
  DailySnapshot,
  BackfillReceipt,
  type HistoryImport,
  ReviewArtifact,
  StorageInfo,
  type AwpStorage,
  type Observation,
  type StorageCommand,
} from "@t3tools/contracts/awp";

import { AwpHttpClient } from "./localClient";
const decodePublications = Schema.decodeUnknownSync(Schema.Array(PublicationRecord));
const decodeInfo = Schema.decodeUnknownSync(StorageInfo);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeBackfills = Schema.decodeUnknownSync(Schema.Array(BackfillReceipt));
const decodeDaily = Schema.decodeUnknownSync(Schema.Array(DailySnapshot));
const decodeReviews = Schema.decodeUnknownSync(Schema.Array(ReviewArtifact));

export class HttpAwpStorage implements AwpStorage {
  private readonly localApi: AwpHttpClient;
  constructor(fetcher?: typeof fetch) {
    this.localApi = new AwpHttpClient(fetcher);
  }
  async listPublications(scope?: string) {
    if (scope === undefined) throw new Error("Unscoped publication queries are server-only");
    return decodePublications(
      await this.localApi.call("/api/awp/storage", { method: "listPublications", scope }),
    );
  }
  savePublication(_record: PublicationRecord): Promise<void> {
    return Promise.reject(new Error("Publication records are server-owned"));
  }
  async initialize() {
    return decodeInfo(await this.localApi.call("/api/awp/storage", { method: "initialize" }));
  }
  private async mutate(command: StorageCommand, signal?: AbortSignal) {
    await this.localApi.call(
      "/api/awp/storage",
      { method: "mutate", mutation: { requestId: SecureRandom.uuidV4Unsafe(), command } },
      signal,
    );
  }
  importHistory(batch: HistoryImport, signal?: AbortSignal) {
    return this.mutate({ type: "importHistory", batch }, signal);
  }
  async listBackfills(scope: string) {
    return decodeBackfills(
      await this.localApi.call("/api/awp/storage", { method: "listBackfills", scope }),
    );
  }
  capture(observation: Observation, snapshot: DailySnapshot, signal?: AbortSignal) {
    return this.mutate({ type: "capture", observation, snapshot }, signal);
  }
  async listDailySnapshots(scope: string) {
    return decodeDaily(
      await this.localApi.call("/api/awp/storage", { method: "listDailySnapshots", scope }),
    );
  }
  observe(observation: Observation, signal?: AbortSignal) {
    return this.mutate({ type: "observe", observation }, signal);
  }
  appendEvents(events: readonly AwpEvent[], signal?: AbortSignal) {
    return this.mutate({ type: "appendEvents", events }, signal);
  }
  saveReview(artifact: ReviewArtifact, signal?: AbortSignal) {
    return this.mutate({ type: "saveReview", artifact }, signal);
  }
  async listEvents(scope: string) {
    return decodeEvents(
      await this.localApi.call("/api/awp/storage", { method: "listEvents", scope }),
    );
  }
  async listReviews(scope: string) {
    return decodeReviews(
      await this.localApi.call("/api/awp/storage", { method: "listReviews", scope }),
    );
  }
}
