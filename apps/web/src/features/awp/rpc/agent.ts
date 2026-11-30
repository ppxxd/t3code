import * as Schema from "effect/Schema";
import { AgentReadMethod, AgentStatus, ProviderError } from "@t3tools/contracts/awpData";
import type { AgentRequest, AgentTransport } from "@t3tools/shared/awpAgent";
import type { RequestOptions } from "../providers/contracts";
import { AwpHttpClient } from "./localClient";
const isRead = Schema.is(AgentReadMethod);
const decodeStatus = Schema.decodeUnknownSync(AgentStatus);
export class HttpAgentTransport implements AgentTransport {
  private readonly localApi: AwpHttpClient;
  constructor(fetcher?: typeof fetch) {
    this.localApi = new AwpHttpClient(fetcher);
  }
  async status() {
    return decodeStatus(await this.localApi.call("/api/awp/agent-status", {}));
  }
  execute(request: AgentRequest, options?: RequestOptions) {
    if (!isRead(request.method))
      return Promise.reject(
        new ProviderError({
          code: "READ_ONLY",
          message: "Действия в Git/Jira через MCP пока недоступны. Разрешено только чтение.",
        }),
      );
    return this.localApi.call(
      "/api/awp/agent",
      {
        method: request.method,
        context: request.context,
        ...(request.method === "getHistory" ? { input: request.input } : {}),
      },
      options?.signal,
      210_000,
    );
  }
}
