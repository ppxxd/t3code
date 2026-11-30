import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import {
  AwpEvent,
  ReviewArtifact,
  StorageInfo,
  type AwpStorage,
  type Observation,
  type StorageCommand,
} from "@t3tools/contracts/awp";

import { AwpHttpClient } from "./localClient";
const decodeInfo = Schema.decodeUnknownSync(StorageInfo);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeReviews = Schema.decodeUnknownSync(Schema.Array(ReviewArtifact));

export class HttpAwpStorage implements AwpStorage {
  private readonly localApi: AwpHttpClient;
  constructor(fetcher?: typeof fetch) {
    this.localApi = new AwpHttpClient(fetcher);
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
