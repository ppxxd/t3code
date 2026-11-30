// @effect-diagnostics nodeBuiltinImport:off - Exercise the real subprocess boundary with an isolated executable fixture, not a live model or MCP account.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { expect, it } from "vite-plus/test";
import { GigacodeAgent } from "./gigacodeAgent";
import { runGigacodeProcess } from "./gigacodeProcess";
import { defaultSettings } from "../../src/features/awp/fixtures";
import { MockProvider } from "../../src/features/awp/providers/mock";
import { MockCodeReviewTool } from "../../src/features/awp/providers/codeReview";
import { HttpAgentTransport } from "../../src/features/awp/rpc/agent";
import { buildAgentRequest } from "@t3tools/shared/awpAgent";
import { validateAgentRead } from "@t3tools/shared/awpAgentValidation";
import type { AgentReadCall } from "@t3tools/contracts/awpData";

const settings = { ...defaultSettings, provider: "mcp" as const };
const result = (method: string, data: unknown, denials: unknown[] = []) =>
  JSON.stringify([
    {
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "r1", name: "mcp__git-ro__get_prs" }] },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "r1", is_error: false }] },
    },
    {
      type: "result",
      subtype: "success",
      is_error: false,
      structured_result: { schemaVersion: 1, method, data },
      permission_denials: denials,
    },
  ]);
async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-gigacode-"));
  const provider = new MockProvider(
    settings,
    [],
    new MockCodeReviewTool(),
    0,
    Date.parse("2026-11-30T12:00:00Z"),
  );
  const responses = {
    getHistory: await provider.getHistory({
      range: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" },
      cursor: null,
    }),
    getPullRequests: await provider.getPullRequests(),
    getMyJiraIssues: await provider.getMyJiraIssues(),
    getTeamActivity: (await provider.getTeamActivity()).map((r) => ({
      ...r,
      summarySource: "agent" as const,
    })),
    getReleaseSummary: await provider.getReleaseSummary(),
  };
  const executable = NodePath.join(directory, "gigacode-fixture");
  const mcpConfigPath = NodePath.join(directory, "mcp-source.json");
  const configPath = NodePath.join(directory, "config.json");
  await NodeFSP.writeFile(
    mcpConfigPath,
    JSON.stringify({
      mcpServers: {
        "git-ro": {
          httpUrl: "https://git.invalid/mcp",
          headers: { Authorization: "fixture-secret" },
          includeTools: ["get_prs"],
        },
        "jira-ro": { httpUrl: "https://jira.invalid/mcp", includeTools: ["get_issues"] },
        unselected: { httpUrl: "https://never.invalid/mcp", includeTools: ["never_call"] },
      },
    }),
  );
  await NodeFSP.writeFile(
    configPath,
    JSON.stringify({
      schemaVersion: 1,
      executable,
      mcpConfigPath,
      readOnlyCredentials: true,
      gitServers: ["git-ro"],
      jiraServers: ["jira-ro"],
    }),
  );
  const script = `#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args.includes('--version')){process.stdout.write('26.11.141\\n');process.exit(0);}
let raw='';process.stdin.on('data',c=>raw+=c);process.stdin.on('end',()=>{
const request=JSON.parse(raw);const source=${JSON.stringify(responses)};
const flag=name=>args[args.indexOf(name)+1];
if(!args.includes('--bare')||flag('--approval-mode')!=='plan'||flag('--output-format')!=='json'||!flag('--exclude-tools').includes('run_shell_command'))process.exit(3);
if(args.some(a=>a.includes('fixture-secret')))process.exit(4);
const mcp=JSON.parse(fs.readFileSync(flag('--mcp-config'),'utf8'));
const names=Object.keys(mcp.mcpServers);if(names.includes('unselected')||(request.method==='getPullRequests'&&names.includes('jira-ro')))process.exit(5);
const schema=JSON.parse(fs.readFileSync(flag('--json-schema').slice(1),'utf8'));if(!schema.properties.method||!schema.properties.schemaVersion)process.exit(6);
if(request.context.jiraLogin==='bad-json'){process.stdout.write('not-json');return;}
let data=source[request.method];if(request.context.jiraLogin==='foreign')data=data.map(p=>({...p,repositoryUrl:'https://outside.invalid/repo'}));
const denials=request.context.jiraLogin==='denied'?[{tool_name:'blocked'}]:[];
const trace=request.context.jiraLogin==='no-mcp'?[]:names.flatMap((name,index)=>[{type:'assistant',message:{content:[{type:'tool_use',id:'read-'+index,name:'mcp__'+name+'__'+mcp.mcpServers[name].includeTools[0]}]}},{type:'user',message:{content:[{type:'tool_result',tool_use_id:'read-'+index,is_error:request.context.jiraLogin==='failed-mcp'}]}}]);
process.stdout.write(JSON.stringify([...trace,{type:'result',subtype:'success',is_error:false,structured_result:{schemaVersion:1,method:request.method,data},permission_denials:denials}]));
});`;
  await NodeFSP.writeFile(executable, script, { mode: 0o700 });
  return {
    directory,
    configPath,
    mcpConfigPath,
    executable,
    responses,
    runDirectory: NodePath.join(directory, "runs"),
    async [Symbol.asyncDispose]() {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    },
  };
}
it("keeps passive status separate from model execution and reads through bounded private subprocess input", async () => {
  await using env = await setup();
  const agent = new GigacodeAgent({ configPath: env.configPath, directory: env.runDirectory });
  expect((await agent.status()).state).toBe("configured");
  const answer = await agent.execute({ method: "getPullRequests", context: settings });
  expect(answer.data).toEqual(env.responses.getPullRequests);
  expect(await NodeFSP.readdir(env.runDirectory)).toEqual([]);
  expect(await NodeFSP.readFile(env.mcpConfigPath, "utf8")).toContain("fixture-secret");
});
it("fails closed for writes, unconfigured CLI, wildcard tool lists and unexpected versions", async () => {
  await using env = await setup();
  let launches = 0;
  const unavailable = new GigacodeAgent({ directory: env.runDirectory }, async () => {
    launches++;
    return "";
  });
  expect((await unavailable.status()).state).toBe("not_configured");
  await expect(
    unavailable.execute({ method: "approvePR", context: settings } as unknown as AgentReadCall),
  ).rejects.toMatchObject({ code: "READ_ONLY" });
  await expect(
    unavailable.execute({ method: "getPullRequests", context: settings }),
  ).rejects.toMatchObject({ code: "CLI_NOT_CONFIGURED" });
  expect(launches).toBe(0);
  const wrongVersion = new GigacodeAgent(
    { configPath: env.configPath, directory: env.runDirectory },
    async () => "99.0.0",
  );
  expect((await wrongVersion.status()).state).toBe("unsupported");
  await expect(
    wrongVersion.execute({ method: "getPullRequests", context: settings }),
  ).rejects.toMatchObject({ code: "CLI_UNSUPPORTED" });
  await NodeFSP.writeFile(
    env.mcpConfigPath,
    JSON.stringify({
      mcpServers: {
        "git-ro": { includeTools: ["*"] },
        "jira-ro": { includeTools: ["get_issues"] },
      },
    }),
  );
  expect(
    (await new GigacodeAgent({ configPath: env.configPath, directory: env.runDirectory }).status())
      .state,
  ).toBe("invalid_config");
});
it.each(["bad-json", "foreign", "denied", "no-mcp", "failed-mcp"])(
  "rejects %s results without leaving private request files",
  async (jiraLogin) => {
    await using env = await setup();
    const agent = new GigacodeAgent({ configPath: env.configPath, directory: env.runDirectory });
    await expect(
      agent.execute({ method: "getPullRequests", context: { ...settings, jiraLogin } }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(await NodeFSP.readdir(env.runDirectory)).toEqual([]);
  },
);
it("rejects wrong Jira ownership, team identities, release totals and forged grouping labels", async () => {
  await using env = await setup();
  expect(validateAgentRead("getMyJiraIssues", settings, env.responses.getMyJiraIssues)).toEqual(
    env.responses.getMyJiraIssues,
  );
  expect(validateAgentRead("getTeamActivity", settings, env.responses.getTeamActivity)).toEqual(
    env.responses.getTeamActivity,
  );
  expect(validateAgentRead("getReleaseSummary", settings, env.responses.getReleaseSummary)).toEqual(
    env.responses.getReleaseSummary,
  );
  const issue = env.responses.getMyJiraIssues[0]!;
  expect(() =>
    validateAgentRead("getMyJiraIssues", settings, [{ ...issue, assignee: "another-person" }]),
  ).toThrow();
  expect(() =>
    validateAgentRead("getTeamActivity", settings, [
      { ...env.responses.getTeamActivity[0]!, member: { ...settings.team[0]!, id: "outside" } },
    ]),
  ).toThrow();
  const release = env.responses.getReleaseSummary[0]!;
  expect(() =>
    validateAgentRead("getReleaseSummary", settings, [{ ...release, total: release.total + 1 }]),
  ).toThrow();
  expect(() =>
    validateAgentRead("getReleaseSummary", settings, [
      { ...release, byPerson: release.byPerson.map((r) => ({ ...r, label: "wrong-person" })) },
    ]),
  ).toThrow();
});
it("does not let a cancelled queued request occupy a worker", async () => {
  await using env = await setup();
  const started = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const gates = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
  let calls = 0;
  const agent = new GigacodeAgent(
    { configPath: env.configPath, directory: env.runDirectory },
    async (input) => {
      if (input.args.includes("--version")) return "26.11.141";
      const index = calls++;
      if (index < 2) {
        started[index]!.resolve();
        return gates[index]!.promise;
      }
      return result("getPullRequests", env.responses.getPullRequests);
    },
  );
  const left = agent.execute({ method: "getPullRequests", context: settings });
  const right = agent.execute({ method: "getPullRequests", context: settings });
  await Promise.all(started.map((s) => s.promise));
  const controller = new AbortController();
  const queued = agent.execute({ method: "getPullRequests", context: settings }, controller.signal);
  controller.abort();
  await expect(queued).rejects.toThrow();
  expect(calls).toBe(2);
  for (const gate of gates) gate.resolve(result("getPullRequests", env.responses.getPullRequests));
  await Promise.all([left, right]);
  expect((await agent.execute({ method: "getPullRequests", context: settings })).data).toEqual(
    env.responses.getPullRequests,
  );
});
it("terminates on timeout, cancellation and oversized output without returning stderr secrets", async () => {
  await using env = await setup();
  const base = {
    executable: process.execPath,
    cwd: env.directory,
    stdin: "",
    timeoutMs: 2000,
    maxBytes: 1024,
  };
  await expect(
    runGigacodeProcess({ ...base, args: ["-e", "setInterval(()=>{},1000)"], timeoutMs: 20 }),
  ).rejects.toMatchObject({ code: "CLI_TIMEOUT" });
  await expect(
    runGigacodeProcess({ ...base, args: ["-e", "process.stdout.write('x'.repeat(4096))"] }),
  ).rejects.toMatchObject({ code: "CLI_RESPONSE_LIMIT" });
  const controller = new AbortController();
  const running = runGigacodeProcess({
    ...base,
    args: ["-e", "setInterval(()=>{},1000)"],
    signal: controller.signal,
  });
  controller.abort();
  await expect(running).rejects.toThrow();
  await expect(
    runGigacodeProcess({
      ...base,
      args: ["-e", "process.stderr.write('DO-NOT-EXPOSE-SECRET');process.exit(7)"],
    }),
  ).rejects.toMatchObject({
    code: "CLI_FAILURE",
    message: expect.not.stringContaining("DO-NOT-EXPOSE-SECRET"),
  });
});
it("blocks writes in the browser transport before sending any request", async () => {
  let requests = 0;
  const transport = new HttpAgentTransport(async () => {
    requests++;
    return new Response();
  });
  await expect(
    transport.execute(
      buildAgentRequest("approvePR", settings, {
        prId: "p",
        headSha: "sha",
        decision: "approve",
        body: "",
      }),
    ),
  ).rejects.toMatchObject({ code: "READ_ONLY" });
  expect(requests).toBe(0);
});

it("routes history reads to Git and Jira and validates the echoed interval before returning a page", async () => {
  await using env = await setup();
  const agent = new GigacodeAgent({ configPath: env.configPath, directory: env.runDirectory });
  const input = {
    range: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" },
    cursor: null,
  };
  const answer = await agent.execute({ method: "getHistory", context: settings, input });
  expect(answer.data).toEqual(env.responses.getHistory);
  await expect(
    agent.execute({
      method: "getHistory",
      context: settings,
      input: { ...input, cursor: "unexpected" },
    }),
  ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
