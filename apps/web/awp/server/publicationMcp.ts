// @effect-diagnostics nodeBuiltinImport:off - A separate administrator-owned MCP connection performs fixed publication calls; models never receive write tools.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ProviderError } from "@t3tools/contracts/awpData";
const Text = Schema.String.check(Schema.isMinLength(1));
const Config = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  provider: Schema.Literal("github"),
  repositories: Schema.Array(Text).check(Schema.isMinLength(1)),
  login: Text,
  server: Schema.Union([
    Schema.Struct({
      command: Text,
      args: Schema.Array(Schema.String),
      env: Schema.Record(Schema.String, Schema.String),
    }),
    Schema.Struct({ url: Text, headers: Schema.Record(Schema.String, Schema.String) }),
  ]),
});
const decodeConfig = Schema.decodeUnknownSync(Config);
export interface PublicationConnection {
  readonly repositories: readonly string[];
  readonly login: string;
  call(
    name: "get_me" | "pull_request_read" | "pull_request_review_write",
    args: Record<string, unknown>,
  ): Promise<unknown>;
  close(): Promise<void>;
}
export async function connectPublicationMcp(
  configPath: string | undefined,
  signal: AbortSignal,
): Promise<PublicationConnection> {
  if (!configPath || !NodePath.isAbsolute(configPath))
    throw new ProviderError({
      code: "NOT_CONFIGURED",
      message: "Публикация не настроена: нужен отдельный AWP_PUBLICATION_CONFIG на сервере.",
    });
  const config = decodeConfig(JSON.parse(await NodeFSP.readFile(configPath, "utf8")));
  const transport =
    "command" in config.server
      ? new StdioClientTransport({
          ...config.server,
          args: [...config.server.args],
          stderr: "ignore",
        })
      : new StreamableHTTPClientTransport(new URL(config.server.url), {
          requestInit: { headers: config.server.headers, redirect: "error" },
        });
  if ("url" in config.server && new URL(config.server.url).protocol !== "https:")
    throw new Error("AWP publication MCP requires HTTPS");
  const client = new Client(
    { name: "workdesk-publication", version: "1.0.0" },
    { capabilities: {} },
  );
  try {
    await client.connect(transport, { signal, timeout: 30_000 });
    const tools = await client.listTools({}, { signal, timeout: 30_000 });
    for (const name of ["get_me", "pull_request_read", "pull_request_review_write"])
      if (!tools.tools.some((t) => t.name === name))
        throw new Error("AWP publication MCP tools unavailable");
    return {
      repositories: config.repositories,
      login: config.login,
      async call(name, args) {
        const result = await client.callTool({ name, arguments: args }, undefined, {
          signal,
          timeout: 30_000,
        });
        if (result.isError) throw new Error("AWP publication MCP call failed");
        const blocks = result.content;
        if (!Array.isArray(blocks)) throw new Error("AWP publication MCP text required");
        const text = blocks
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n");
        if (typeof text !== "string" || Buffer.byteLength(text) > 2 * 1024 * 1024)
          throw new Error("AWP publication MCP response limit");
        // GitHub's read tools return native JSON in text blocks. Write acknowledgements are
        // deliberately ignored: a read-back of the created review supplies the receipt.
        if (name === "pull_request_review_write") return null;
        return JSON.parse(text) as unknown;
      },
      close: () => client.close(),
    };
  } catch (cause) {
    await client.close();
    throw cause;
  }
}
