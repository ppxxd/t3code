import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import {
  AwpEvent,
  ReviewArtifact,
  StorageInfo,
  type AwpStorage,
  type Observation,
  type StorageCall,
  type StorageCommand,
} from "@t3tools/contracts/awp";

const decodeSession = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));
const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({ schemaVersion: Schema.Literal(1), data: Schema.Unknown }),
);
const decodeError = Schema.decodeUnknownSync(Schema.Struct({ error: Schema.String }));
const decodeInfo = Schema.decodeUnknownSync(StorageInfo);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeReviews = Schema.decodeUnknownSync(Schema.Array(ReviewArtifact));

export class HttpAwpStorage implements AwpStorage {
  private session: Promise<string> | null = null;
  constructor(
    private readonly fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {}
  private token() {
    if (!this.session)
      this.session = this.fetcher("/api/awp/session", {
        headers: { "x-awp-client": "1" },
        credentials: "same-origin",
        signal: AbortSignal.timeout(15_000),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Не удалось подключиться к локальному хранилищу AWP.");
          return decodeSession(await response.json()).token;
        })
        .catch((cause: unknown) => {
          this.session = null;
          throw cause;
        });
    return this.session;
  }
  private async call(input: StorageCall, signal?: AbortSignal) {
    const request = async () =>
      this.fetcher("/api/awp/storage", {
        method: "POST",
        headers: { "content-type": "application/json", "x-awp-token": await this.token() },
        credentials: "same-origin",
        body: JSON.stringify(input),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
          : AbortSignal.timeout(15_000),
      });
    let response = await request();
    if (response.status === 401) {
      // Authentication failed before dispatch: renewing the session may retry this exact request safely.
      this.session = null;
      response = await request();
    }
    if (!response.ok) {
      const error = decodeError(await response.json());
      throw new Error(error.error);
    }
    return decodeEnvelope(await response.json()).data;
  }
  async initialize() {
    return decodeInfo(await this.call({ method: "initialize" }));
  }
  private async mutate(command: StorageCommand, signal?: AbortSignal) {
    await this.call(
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
    return decodeEvents(await this.call({ method: "listEvents", scope }));
  }
  async listReviews(scope: string) {
    return decodeReviews(await this.call({ method: "listReviews", scope }));
  }
}
