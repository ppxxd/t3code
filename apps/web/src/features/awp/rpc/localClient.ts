import * as Schema from "effect/Schema";
import { ProviderError } from "../domain";
const decodeSession = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));
const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({ schemaVersion: Schema.Literal(1), data: Schema.Unknown }),
);
const decodeError = Schema.decodeUnknownSync(
  Schema.Struct({ error: Schema.String, code: Schema.optional(ProviderError.fields.code) }),
);
export class AwpHttpClient {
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
          if (!response.ok) throw new Error("Не удалось подключиться к локальному серверу AWP.");
          return decodeSession(await response.json()).token;
        })
        .catch((cause: unknown) => {
          this.session = null;
          throw cause;
        });
    return this.session;
  }
  async call(
    path:
      | "/api/awp/storage"
      | "/api/awp/agent"
      | "/api/awp/agent-status"
      | "/api/awp/review"
      | "/api/awp/publications",
    input: unknown,
    signal?: AbortSignal,
    timeoutMs = 15_000,
  ) {
    const request = async () =>
      this.fetcher(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-awp-token": await this.token() },
        credentials: "same-origin",
        body: JSON.stringify(input),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      });
    let response = await request();
    if (response.status === 401) {
      this.session = null;
      response = await request();
    }
    if (!response.ok) {
      const failure = decodeError(await response.json());
      if (failure.code) throw new ProviderError({ code: failure.code, message: failure.error });
      throw new Error(failure.error);
    }
    return decodeEnvelope(await response.json()).data;
  }
}
