// @effect-diagnostics nodeBuiltinImport:off - Integration test of the loopback HTTP boundary with real sockets and a temporary journal.
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { expect, it } from "vite-plus/test";
import { FileAwpStorage } from "./fileStorage";
import { storageMiddleware } from "./storagePlugin";
import { GigacodeAgent } from "./gigacodeAgent";
import { HttpAgentTransport } from "../../src/features/awp/rpc/agent";
import { buildAgentRequest } from "@t3tools/shared/awpAgent";
import { defaultSettings } from "../../src/features/awp/fixtures";
import { HttpAwpStorage } from "../../src/features/awp/rpc/storage";

it("rejects cross-origin, rebinding and unauthenticated access, then restores data through the HTTP adapter", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-http-"));
  let storage = new FileAwpStorage(directory);
  let launches = 0;
  const agent = new GigacodeAgent({ directory: NodePath.join(directory, "runs") }, async () => {
    launches++;
    return "";
  });
  let middleware = storageMiddleware(storage, agent);
  const server = NodeHttp.createServer((req, res) =>
    middleware(req, res, () => {
      res.writeHead(404);
      res.end();
    }),
  );
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No loopback address");
    const origin = `http://127.0.0.1:${address.port}`;
    const sessionUrl = origin + "/api/awp/session";
    expect((await fetch(sessionUrl)).status).toBe(403);
    expect(
      (
        await fetch(sessionUrl, {
          headers: { "x-awp-client": "1", origin: "https://outside.invalid" },
        })
      ).status,
    ).toBe(403);
    const rebinding = await new Promise<number | undefined>((resolve, reject) => {
      const request = NodeHttp.request(
        sessionUrl,
        { headers: { "x-awp-client": "1", host: `evil.invalid:${address.port}` } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(rebinding).toBe(403);
    expect(
      (
        await fetch(origin + "/api/awp/storage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"method":"initialize"}',
        })
      ).status,
    ).toBe(401);
    expect(await NodeFSP.readdir(directory)).toEqual([]);
    const client = new HttpAwpStorage((url, init) => fetch(new URL(String(url), origin), init));
    expect(await client.initialize()).toEqual({ schemaVersion: 1, durable: true });
    const reader = new HttpAgentTransport((url, init) => fetch(new URL(String(url), origin), init));
    expect((await reader.status()).state).toBe("not_configured");
    await expect(
      reader.execute(buildAgentRequest("getPullRequests", { ...defaultSettings, provider: "mcp" })),
    ).rejects.toMatchObject({ code: "CLI_NOT_CONFIGURED" });
    const session = (await (
      await fetch(sessionUrl, { headers: { "x-awp-client": "1" } })
    ).json()) as { token: string };
    const denied = await fetch(origin + "/api/awp/agent", {
      method: "POST",
      headers: { "content-type": "application/json", "x-awp-token": session.token },
      body: JSON.stringify({
        method: "approvePR",
        context: { ...defaultSettings, provider: "mcp" },
        executable: "ignored",
        prompt: "ignored",
      }),
    });
    expect(((await denied.json()) as { code: string }).code).toBe("READ_ONLY");
    expect(launches).toBe(0);
    const observation = {
      scope: "mock:team",
      source: "mock" as const,
      observedAt: "2026-11-30T12:00:00.000Z",
      issues: [{ entityId: "APP-1", status: "todo" as const }],
      pullRequests: [],
    };
    await client.observe(observation);
    await client.observe({ ...observation, issues: [{ entityId: "APP-1", status: "done" }] });
    expect(await client.listEvents(observation.scope)).toHaveLength(1);
    const controller = new AbortController();
    controller.abort();
    await expect(client.observe(observation, controller.signal)).rejects.toThrow();
    expect(await client.listEvents(observation.scope)).toHaveLength(1);
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await storage.close();
    storage = new FileAwpStorage(directory);
    middleware = storageMiddleware(storage, agent);
    await new Promise<void>((resolve) => server.listen(address.port, "127.0.0.1", resolve));
    expect(await client.listEvents(observation.scope)).toHaveLength(1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await storage.close();
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
