// @effect-diagnostics nodeBuiltinImport:off - Isolated native MCP fixtures and real journal restart prove no writes happen before confirmation or on retry.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeHttp from "node:http";
import { expect, it } from "vite-plus/test";
import { Publications } from "./publications";
import { connectPublicationMcp, type PublicationConnection } from "./publicationMcp";
import { FileAwpStorage } from "./fileStorage";
import { storageMiddleware } from "./storagePlugin";
import { HttpPublicationTool } from "../../src/features/awp/rpc/publications";
import { createAwpStore } from "../../src/features/awp/store";
import { defaultSettings } from "../../src/features/awp/fixtures";
import { contextKey } from "@t3tools/shared/awpHistory";
const repository = "https://github.com/acme/platform-api";
const settings = {
  ...defaultSettings,
  provider: "mcp" as const,
  gitLogin: "reviewer",
  repositories: [repository],
};
const head = "a".repeat(40),
  base = "b".repeat(40);
const input = {
  repositoryUrl: repository,
  prId: "pr-1",
  number: 7,
  headSha: head,
  kind: "comment" as const,
  body: "Please bound retries.",
};
async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-publish-"));
  const stores: FileAwpStorage[] = [];
  const open = () => {
    const s = new FileAwpStorage(directory);
    stores.push(s);
    return s;
  };
  const storage = open();
  let now = Date.parse("2026-12-01T10:00:00Z");
  const mode = {
    head,
    base,
    login: "reviewer",
    author: "developer",
    closed: false,
    missingPatch: false,
    pending: false,
    lost: false,
    noWrite: false,
    hide: false,
    filesMismatch: false,
  };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const reviews: Record<string, unknown>[] = [];
  const connect = async (): Promise<PublicationConnection> => ({
    repositories: [repository],
    login: "reviewer",
    close: async () => {},
    async call(name, args) {
      calls.push({ name, args });
      if (name === "get_me") return { login: mode.login };
      if (name === "pull_request_read") {
        if (args.method === "get")
          return {
            number: 7,
            html_url: repository + "/pull/7",
            state: mode.closed ? "closed" : "open",
            draft: false,
            merged: false,
            user: { login: mode.author },
            head: { sha: mode.head },
            base: { sha: mode.base },
            changed_files: mode.filesMismatch ? 2 : 1,
          };
        if (args.method === "get_files")
          return [
            {
              filename: "a.ts",
              ...(mode.missingPatch ? {} : { patch: "@@ -0,0 +1 @@\n+export const deadline=1;" }),
            },
          ];
        if (args.method === "get_reviews")
          return [
            ...(mode.hide ? [] : reviews),
            ...(mode.pending
              ? [
                  {
                    id: 100,
                    state: "PENDING",
                    user: { login: "reviewer" },
                    html_url: repository + "/pull/7#pullrequestreview-100",
                  },
                ]
              : []),
          ];
      }
      if (name === "pull_request_review_write") {
        if (!mode.noWrite)
          reviews.push({
            id: 42,
            state: (
              {
                COMMENT: "COMMENTED",
                APPROVE: "APPROVED",
                REQUEST_CHANGES: "CHANGES_REQUESTED",
              } as Record<string, string>
            )[String(args.event)],
            body: args.body,
            user: { login: "reviewer" },
            commit_id: args.commitID,
            submitted_at: new Date(now).toISOString(),
            html_url: repository + "/pull/7#pullrequestreview-42",
          });
        if (mode.lost) throw new Error("Lost HTTP response");
        return "success";
      }
      throw new Error("Unexpected tool");
    },
  });
  const service = (s = storage) => new Publications(s, connect, () => now);
  return {
    directory,
    storage,
    open,
    mode,
    calls,
    reviews,
    service,
    advance: () => {
      now += 6 * 60_000;
    },
    async [Symbol.asyncDispose]() {
      await Promise.allSettled(stores.map((s) => s.close()));
      await NodeFSP.rm(directory, { recursive: true, force: true });
    },
  };
}
it.each(["approve", "request_changes", "comment"] as const)(
  "prepares %s without writing, confirms one pinned native operation and returns its verified receipt",
  async (kind) => {
    await using env = await setup();
    const service = env.service();
    const plan = await service.prepare(settings, { ...input, kind });
    expect(env.calls.some((c) => c.name === "pull_request_review_write")).toBe(false);
    expect(plan.input.body).toContain(input.body);
    expect(plan.input.body).toMatch(/\[awp:[a-f0-9]{64}\]/);
    const receipt = await service.confirm(plan.token);
    expect(receipt).toMatchObject({
      kind,
      prId: input.prId,
      headSha: head,
      source: "mcp",
      id: repository + "/pull/7#pullrequestreview-42",
      body: input.body,
    });
    expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
    expect(env.calls.find((c) => c.name === "pull_request_review_write")!.args).toMatchObject({
      method: "create",
      commitID: head,
      body: plan.input.body,
    });
    expect(await service.confirm(plan.token)).toEqual(receipt);
    expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
    const journal = await NodeFSP.readFile(NodePath.join(env.directory, "journal.jsonl"), "utf8");
    expect(journal).not.toContain(input.body);
    await env.storage.close();
    const restored = env.open();
    const resumed = env.service(restored);
    const next = await resumed.prepare(settings, { ...input, kind });
    expect(await resumed.confirm(next.token)).toEqual(receipt);
    expect((await restored.listPublications(contextKey(settings)))[0]!.state).toBe("confirmed");
    const fresh = createAwpStore({
      storage: restored,
      autoBackfill: false,
      settingsRepository: {
        load: () => ({ schemaVersion: 2, settings, reviews: [], receipts: [] }),
        save: () => {},
      },
    });
    await fresh.getState().initialize();
    expect(fresh.getState().receipts).toHaveLength(1);
    expect(fresh.getState().receipts[0]).toMatchObject({
      id: repository + "/pull/7#pullrequestreview-42",
      body: "",
      source: "mcp",
    });
    expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
  },
);
it.each(["head", "base", "login", "author", "closed", "missingPatch", "filesMismatch"] as const)(
  "rejects %s changes before external publication",
  async (kind) => {
    await using env = await setup();
    const service = env.service();
    const action = { ...input, kind: "approve" as const };
    const plan = await service.prepare(settings, action);
    if (kind === "head" || kind === "base") env.mode[kind] = "c".repeat(40);
    else if (kind === "login") env.mode.login = "other";
    else if (kind === "author") env.mode.author = "reviewer";
    else env.mode[kind] = true;
    if (kind === "missingPatch" || kind === "filesMismatch")
      await expect(service.prepare(settings, action)).rejects.toThrow();
    else await expect(service.confirm(plan.token)).rejects.toThrow();
    expect(env.calls.some((c) => c.name === "pull_request_review_write")).toBe(false);
  },
);
it("recovers a lost write response by marker and never blindly resends an unknown result after restart", async () => {
  await using env = await setup();
  env.mode.lost = true;
  env.mode.hide = true;
  const service = env.service();
  const plan = await service.prepare(settings, input);
  await expect(service.confirm(plan.token)).rejects.toMatchObject({ code: "INVALID_ACTION" });
  await env.storage.close();
  const restored = env.open();
  const resumed = env.service(restored);
  const next = await resumed.prepare(settings, input);
  await expect(resumed.confirm(next.token)).rejects.toMatchObject({ code: "INVALID_ACTION" });
  expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
  const edited = await resumed.prepare(
    { ...settings, jiraProjects: ["OTHER"] },
    { ...input, body: "Edited retry text" },
  );
  await expect(resumed.confirm(edited.token)).rejects.toMatchObject({ code: "INVALID_ACTION" });
  expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
  env.mode.hide = false;
  expect((await resumed.confirm(next.token)).id).toBe(repository + "/pull/7#pullrequestreview-42");
  expect(env.calls.filter((c) => c.name === "pull_request_review_write")).toHaveLength(1);
});
it("blocks expired confirmations, pending native drafts, cancellation and writes outside the configured repository", async () => {
  await using env = await setup();
  const service = env.service();
  const plan = await service.prepare(settings, input);
  const abort = new AbortController();
  abort.abort();
  await expect(service.confirm(plan.token, abort.signal)).rejects.toThrow();
  env.mode.pending = true;
  await expect(service.confirm(plan.token)).rejects.toThrow();
  env.mode.pending = false;
  env.advance();
  await expect(service.confirm(plan.token)).rejects.toThrow();
  await expect(
    service.prepare(settings, { ...input, repositoryUrl: "https://github.com/acme/other" }),
  ).rejects.toThrow();
  expect(env.calls.some((c) => c.name === "pull_request_review_write")).toBe(false);
});
it("exposes prepare/confirm through authenticated HTTP and prevents browser forgery of publication records", async () => {
  await using env = await setup();
  const service = env.service();
  const middleware = storageMiddleware(env.storage, undefined, undefined, service);
  const server = NodeHttp.createServer((req, res) =>
    middleware(req, res, () => {
      res.writeHead(404);
      res.end();
    }),
  );
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    const origin = `http://127.0.0.1:${address.port}`;
    const tool = new HttpPublicationTool((url, init) => fetch(new URL(String(url), origin), init));
    const plan = await tool.prepare(settings, input);
    expect(env.calls.some((c) => c.name === "pull_request_review_write")).toBe(false);
    const receipt = await tool.confirm(plan.token);
    expect(receipt.id).toBe(repository + "/pull/7#pullrequestreview-42");
    const session = await fetch(origin + "/api/awp/session", { headers: { "x-awp-client": "1" } });
    const { token } = await session.json();
    const request = {
      method: "POST",
      headers: { "content-type": "application/json", "x-awp-token": token },
    };
    expect(
      (
        await fetch(origin + "/api/awp/publications", {
          ...request,
          headers: { ...request.headers, origin: "https://evil.invalid" },
          body: JSON.stringify({ method: "confirm", token: plan.token }),
        })
      ).status,
    ).toBe(403);
    const record = (await env.storage.listPublications(contextKey(settings)))[0]!;
    const forged = await fetch(origin + "/api/awp/storage", {
      ...request,
      body: JSON.stringify({
        method: "mutate",
        mutation: {
          requestId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          command: { type: "savePublication", record },
        },
      }),
    });
    expect(forged.status).toBe(503);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it("uses the SDK stdio MCP transport with fixed tool names and private configuration", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-native-mcp-"));
  try {
    const fixture = NodePath.join(directory, "mcp.mjs");
    await NodeFSP.writeFile(
      fixture,
      `import * as r from 'node:readline';
for await(const line of r.createInterface({input:process.stdin})) {
 const req=JSON.parse(line);if(req.id===undefined)continue;let result;
 if(req.method==='initialize')result={protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};
 else if(req.method==='tools/list')result={tools:['get_me','pull_request_read','pull_request_review_write'].map(name=>({name,inputSchema:{type:'object',properties:{}}}))};
 else if(req.method==='tools/call')result={content:[{type:'text',text:JSON.stringify({login:'reviewer'})}]};
 else if(req.method==='ping')result={};
 else throw new Error('Unexpected request');
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result})+'\\n');
}`,
    );
    const path = NodePath.join(directory, "config.json");
    await NodeFSP.writeFile(
      path,
      JSON.stringify({
        schemaVersion: 1,
        provider: "github",
        repositories: [repository],
        login: "reviewer",
        server: { command: process.execPath, args: [fixture], env: {} },
      }),
    );
    const connection = await connectPublicationMcp(path, AbortSignal.timeout(10_000));
    try {
      expect(await connection.call("get_me", {})).toEqual({ login: "reviewer" });
    } finally {
      await connection.close();
    }
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
