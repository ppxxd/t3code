// @effect-diagnostics nodeBuiltinImport:off - Vite's server adapter supplies private per-request files to the installed GigaCode CLI.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import {
  AgentReadMethod,
  ProviderError,
  type AgentReadCall,
  type AgentStatus,
  type Settings,
} from "@t3tools/contracts/awpData";
import { buildAgentRequest, parseAgentResponse, type AgentRequest } from "@t3tools/shared/awpAgent";
import { validateAgentRead } from "@t3tools/shared/awpAgentValidation";
import { runGigacodeProcess, type ProcessInput } from "./gigacodeProcess";

const isProviderError = Schema.is(ProviderError);
const Version = "26.11.141";
const Tools = Schema.Array(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_./-]+$/))).check(
  Schema.isMinLength(1),
);
const Config = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  executable: Schema.String,
  mcpConfigPath: Schema.String,
  readOnlyCredentials: Schema.Literal(true),
  gitServers: Schema.Array(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,32}$/))).check(
    Schema.isMinLength(1),
  ),
  jiraServers: Schema.Array(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,32}$/))).check(
    Schema.isMinLength(1),
  ),
});
const decodeConfig = Schema.decodeUnknownSync(Config);
const decodeMcp = Schema.decodeUnknownSync(
  Schema.Struct({ mcpServers: Schema.Record(Schema.String, Schema.Unknown) }),
);
const decodeServer = Schema.decodeUnknownSync(Schema.Struct({ includeTools: Tools }));
const decodeMethods = Schema.decodeUnknownSync(AgentReadMethod);
const decodeMessages = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown));
const decodeResult = Schema.decodeUnknownSync(
  Schema.Struct({
    type: Schema.Literal("result"),
    subtype: Schema.Literal("success"),
    is_error: Schema.Literal(false),
    structured_result: Schema.Unknown,
    permission_denials: Schema.Array(Schema.Unknown),
  }),
);
const NativeMessage = Schema.Struct({
  type: Schema.Literals(["assistant", "user"]),
  message: Schema.Struct({ content: Schema.Array(Schema.Unknown) }),
});
const ToolUse = Schema.Struct({
  type: Schema.Literal("tool_use"),
  id: Schema.String,
  name: Schema.String,
});
const ToolResult = Schema.Struct({
  type: Schema.Literal("tool_result"),
  tool_use_id: Schema.String,
  is_error: Schema.Boolean,
});
const isNativeMessage = Schema.is(NativeMessage);
const isToolUse = Schema.is(ToolUse);
const isToolResult = Schema.is(ToolResult);
function requireMcpEvidence(messages: readonly unknown[], groups: readonly (readonly string[])[]) {
  const blocks = messages.filter(isNativeMessage).flatMap((m) => m.message.content);
  const results = blocks.filter(isToolResult);
  if (results.some((r) => r.is_error)) throw new Error("MCP tool failed");
  const successful = new Set(results.filter((r) => !r.is_error).map((r) => r.tool_use_id));
  const used = blocks.filter(isToolUse).filter((tool) => successful.has(tool.id));
  if (
    groups.some(
      (names) => !used.some((tool) => names.some((name) => tool.name.startsWith(`mcp__${name}__`))),
    )
  )
    throw new Error("No successful scoped MCP read");
}
const excluded =
  "read_file,edit,notebook_edit,run_shell_command,write_file,exec,agent,skill,save_memory";
function invalidConfig() {
  return new ProviderError({
    code: "CLI_NOT_CONFIGURED",
    message: "Проверьте серверную конфигурацию GigaCode и явные списки MCP-инструментов чтения.",
  });
}

export class GigacodeAgent {
  private active = 0;
  private readonly waiters: { grant: () => void; cancel: () => void }[] = [];
  constructor(
    private readonly options: {
      readonly configPath?: string | undefined;
      readonly directory: string;
    },
    private readonly run: (input: ProcessInput) => Promise<string> = runGigacodeProcess,
  ) {}
  private async config() {
    if (!this.options.configPath)
      throw new ProviderError({
        code: "CLI_NOT_CONFIGURED",
        message:
          "Серверное подключение GigaCode для AWP не настроено. Проверьте настройку источника данных.",
      });
    try {
      const config = decodeConfig(
        JSON.parse(await NodeFSP.readFile(this.options.configPath, "utf8")) as unknown,
      );
      if (!NodePath.isAbsolute(config.executable) || !NodePath.isAbsolute(config.mcpConfigPath))
        throw invalidConfig();
      const mcp = decodeMcp(
        JSON.parse(await NodeFSP.readFile(config.mcpConfigPath, "utf8")) as unknown,
      );
      const selected = new Map<string, unknown>();
      for (const name of new Set([...config.gitServers, ...config.jiraServers])) {
        const server = mcp.mcpServers[name];
        decodeServer(server);
        selected.set(name, server);
      }
      return { ...config, mcpServers: Object.fromEntries(selected) };
    } catch {
      throw invalidConfig();
    }
  }
  private async version(executable: string, signal?: AbortSignal) {
    const result = (
      await this.run({
        executable,
        args: ["--bare", "--version"],
        cwd: this.options.directory,
        stdin: "",
        timeoutMs: 5000,
        maxBytes: 16 * 1024,
        signal,
      })
    ).trim();
    if (result !== Version)
      throw new ProviderError({
        code: "CLI_UNSUPPORTED",
        message: `Для этого адаптера требуется проверенная версия GigaCode ${Version}.`,
      });
    return result;
  }
  async status(): Promise<AgentStatus> {
    if (!this.options.configPath)
      return {
        schemaVersion: 1,
        state: "not_configured",
        version: null,
        readOnly: true,
        message: "GigaCode не настроен на сервере. Mock остаётся доступен.",
      };
    try {
      const config = await this.config();
      await NodeFSP.mkdir(this.options.directory, { recursive: true, mode: 0o700 });
      const version = await this.version(config.executable);
      return {
        schemaVersion: 1,
        state: "configured",
        version,
        readOnly: true,
        message: "Настроено чтение через GigaCode. Доступ к Git/Jira будет проверен при Refresh.",
      };
    } catch (cause) {
      const code = isProviderError(cause) ? cause.code : "CLI_NOT_CONFIGURED";
      return {
        schemaVersion: 1,
        state:
          code === "CLI_UNSUPPORTED"
            ? "unsupported"
            : code === "CLI_UNAVAILABLE" || code === "CLI_TIMEOUT"
              ? "unavailable"
              : "invalid_config",
        version: null,
        readOnly: true,
        message: isProviderError(cause)
          ? cause.message
          : "Проверьте серверную конфигурацию GigaCode.",
      };
    }
  }
  private acquire(signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const grant = () => {
        signal?.removeEventListener("abort", cancel);
        this.active++;
        resolve(() => {
          this.active--;
          this.waiters.shift()?.grant();
        });
      };
      const cancel = () => {
        const index = this.waiters.findIndex((w) => w.grant === grant);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(signal?.reason ?? new Error("Aborted"));
      };
      if (this.active < 2) grant();
      else if (this.waiters.length >= 8)
        reject(
          new ProviderError({
            code: "CLI_BUSY",
            message: "GigaCode занят другими чтениями. Повторите Refresh позже.",
          }),
        );
      else {
        this.waiters.push({ grant, cancel });
        signal?.addEventListener("abort", cancel, { once: true });
      }
    });
  }
  async execute(input: AgentReadCall, signal?: AbortSignal) {
    try {
      decodeMethods(input.method);
    } catch {
      throw new ProviderError({
        code: "READ_ONLY",
        message: "Через этот транспорт разрешено только чтение Git/Jira.",
      });
    }
    if (input.context.provider !== "mcp")
      throw new ProviderError({
        code: "INVALID_RESPONSE",
        message: "Для серверного чтения выберите провайдер MCP.",
      });
    const selected: ("git" | "jira")[] =
      input.method === "getPullRequests" || input.method === "getReviewTarget"
        ? ["git"]
        : input.method === "getTeamActivity" || input.method === "getHistory"
          ? ["git", "jira"]
          : ["jira"];
    const teamRead = input.method === "getTeamActivity" && input.context.team.length > 0;
    const evidence: ("git" | "jira")[] = [];
    if (
      (input.method === "getPullRequests" ||
        input.method === "getReviewTarget" ||
        input.method === "getHistory" ||
        teamRead) &&
      input.context.repositories.length > 0
    )
      evidence.push("git");
    if (
      (input.method === "getMyJiraIssues" ||
        input.method === "getReleaseSummary" ||
        input.method === "getHistory" ||
        teamRead) &&
      input.context.jiraProjects.length > 0
    )
      evidence.push("jira");
    const request = buildAgentRequest(
      input.method,
      input.context,
      input.method === "getHistory" || input.method === "getReviewTarget" ? input.input : null,
    );
    const raw = await this.invoke(request, selected, evidence, signal);
    const data = parseAgentResponse(input.method, raw);
    validateAgentRead(
      input.method,
      input.context,
      data,
      input.method === "getHistory" || input.method === "getReviewTarget" ? input.input : undefined,
    );
    return { schemaVersion: 1, method: input.method, data };
  }
  readWorkflow(
    context: Settings,
    prompt: string,
    schema: Record<string, unknown>,
    tools: readonly string[] | undefined,
    signal?: AbortSignal,
    stepId?: string,
  ) {
    const request: AgentRequest = {
      schemaVersion: 1,
      method: "runCodeReview",
      context,
      input: { stepId },
      prompt,
      responseSchema: { schema, definitions: {} } as AgentRequest["responseSchema"],
    };
    return this.invoke(request, ["git"], tools ? ["git"] : [], signal, { tools });
  }
  private async invoke(
    request: AgentRequest,
    selected: readonly ("git" | "jira")[],
    evidence: readonly ("git" | "jira")[],
    signal?: AbortSignal,
    step?: { tools: readonly string[] | undefined },
  ) {
    const release = await this.acquire(signal);
    let temporary: string | undefined;
    try {
      signal?.throwIfAborted();
      const config = await this.config();
      await NodeFSP.mkdir(this.options.directory, { recursive: true, mode: 0o700 });
      await this.version(config.executable, signal);
      const names = selected.flatMap((kind) =>
        kind === "git" ? config.gitServers : config.jiraServers,
      );
      const mcpServers = Object.fromEntries(
        [...new Set(names)].map((name) => [name, config.mcpServers[name]]),
      );
      let allowed = Object.entries(mcpServers).flatMap(([name, server]) =>
        decodeServer(server).includeTools.map((tool) => `mcp__${name}__${tool}`),
      );
      if (step) {
        const requested = step.tools ?? ["tool_search"];
        if (
          requested.some(
            (tool) => !allowed.includes(tool) && !["tool_search", "tool_call"].includes(tool),
          )
        )
          throw new ProviderError({
            code: "READ_ONLY",
            message: "Workflow запросил неразрешённый инструмент.",
          });
        allowed = [...requested];
      }
      temporary = await NodeFSP.mkdtemp(NodePath.join(this.options.directory, "read-"));
      const mcpPath = NodePath.join(temporary, "mcp.json");
      const schemaPath = NodePath.join(temporary, "schema.json");
      const schema = {
        ...request.responseSchema.schema,
        $defs: request.responseSchema.definitions,
      };
      await NodeFSP.writeFile(mcpPath, JSON.stringify({ mcpServers }), { mode: 0o600, flag: "wx" });
      await NodeFSP.writeFile(schemaPath, JSON.stringify(schema), { mode: 0o600, flag: "wx" });
      const args = [
        "--bare",
        "--chat-recording=false",
        "--max-session-turns",
        "16",
        "--approval-mode",
        "plan",
        "--output-format",
        "json",
        "--json-schema",
        `@${schemaPath}`,
        "--mcp-config",
        mcpPath,
        "--allowed-mcp-server-names",
        [...new Set(names)].join(","),
        "--exclude-tools",
        excluded,
        "--allowed-tools",
        allowed.join(","),
        "--prompt",
        "Execute the read-only AWP request supplied on stdin. Use only its listed scope and return the supplied structured response.",
      ];
      const stdout = await this.run({
        executable: config.executable,
        args,
        cwd: temporary,
        stdin: JSON.stringify(request),
        timeoutMs: 90_000,
        maxBytes: 8 * 1024 * 1024,
        signal,
      });
      let raw: unknown;
      try {
        const messages = decodeMessages(JSON.parse(stdout) as unknown);
        const groups = evidence.map((kind) => [
          ...(kind === "git" ? config.gitServers : config.jiraServers),
        ]);
        requireMcpEvidence(messages, groups);
        const result = decodeResult(messages.at(-1));
        if (result.permission_denials.length > 0) throw new Error("Permission denied");
        raw = result.structured_result;
      } catch {
        throw new ProviderError({
          code: "INVALID_RESPONSE",
          message: "GigaCode не вернул подтверждённый структурированный результат чтения.",
        });
      }
      return raw;
    } finally {
      try {
        if (temporary) await NodeFSP.rm(temporary, { recursive: true, force: true });
      } finally {
        release();
      }
    }
  }
}
