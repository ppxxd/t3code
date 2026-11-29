// @effect-diagnostics nodeBuiltinImport:off - Exercise real filesystem durability and restart, isolated in temporary directories.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";
import { FileAwpStorage } from "./fileStorage";
import type { Observation, ReviewArtifact } from "@t3tools/contracts/awp";

const baseline: Observation = {
  scope: "mock:team",
  source: "mock",
  observedAt: "2026-11-30T12:00:00.000Z",
  issues: [
    { entityId: "APP-1", status: "todo" },
    { entityId: "APP-2", status: "done" },
  ],
  pullRequests: [],
};
const changed = (status: "todo" | "review" | "done"): Observation => ({
  ...baseline,
  issues: [{ entityId: "APP-1", status }, baseline.issues[1]!],
});
const artifact: ReviewArtifact = {
  schemaVersion: 1,
  scope: baseline.scope,
  source: "mock",
  sensitivity: "internal",
  id: "report-1",
  prId: "pr-1",
  repository: "repo-a",
  headSha: "sha",
  createdAt: baseline.observedAt,
  verdict: "clear",
  findingsCount: 0,
  blockersCount: 0,
  summary: "Review summary",
};
async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-journal-"));
  const stores: FileAwpStorage[] = [];
  return {
    directory,
    path: NodePath.join(directory, "journal.jsonl"),
    open() {
      const storage = new FileAwpStorage(directory);
      stores.push(storage);
      return storage;
    },
    async [Symbol.asyncDispose]() {
      await Promise.allSettled(stores.map((s) => s.close()));
      await NodeFSP.rm(directory, { recursive: true, force: true });
    },
  };
}
it("restores baselines, ABA transitions and review summaries after restart and journals only changed facts", async () => {
  await using env = await setup();
  const first = env.open();
  expect(await first.initialize()).toEqual({ schemaVersion: 1, durable: true });
  await first.observe(baseline);
  await first.observe(changed("review"));
  await first.observe(changed("todo"));
  await first.observe(changed("review"));
  await first.saveReview(artifact);
  const original = await first.listEvents(baseline.scope);
  await first.close();
  const restored = env.open();
  expect(await restored.listEvents(baseline.scope)).toEqual(original);
  expect(original).toHaveLength(3);
  expect(await restored.listReviews(baseline.scope)).toEqual([artifact]);
  await restored.observe(changed("review"));
  expect(await restored.listEvents(baseline.scope)).toEqual(original);
  await restored.observe(changed("done"));
  expect((await restored.listEvents(baseline.scope)).at(-1)!.revision).toBe(4);
  const frames = (await NodeFSP.readFile(env.path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(frames[0].entry.command.observation.issues).toHaveLength(2);
  expect(frames[1].entry.command.observation.issues).toHaveLength(1);
  expect(frames[5].entry.command).toBeNull();
});
it("serializes writes and deduplicates request IDs even after restart and later changes", async () => {
  await using env = await setup();
  const first = env.open();
  const requestId = NodeCrypto.randomUUID();
  await first.mutate({ requestId, command: { type: "observe", observation: baseline } });
  await Promise.all([first.observe(changed("review")), first.observe(changed("done"))]);
  await first.close();
  const restored = env.open();
  await restored.mutate({ requestId, command: { type: "observe", observation: baseline } });
  expect(await restored.listEvents(baseline.scope)).toHaveLength(2);
  await restored.observe(changed("done"));
  expect(await restored.listEvents(baseline.scope)).toHaveLength(2);
  const before = await NodeFSP.readFile(env.path);
  await expect(
    restored.mutate({ requestId, command: { type: "observe", observation: changed("review") } }),
  ).rejects.toThrow("Conflicting");
  const controller = new AbortController();
  controller.abort();
  await expect(restored.observe(changed("review"), controller.signal)).rejects.toThrow();
  expect(await NodeFSP.readFile(env.path)).toEqual(before);
});
it("archives a torn tail, restores confirmed records and continues appending", async () => {
  await using env = await setup();
  const first = env.open();
  await first.observe(baseline);
  await first.observe(changed("review"));
  const events = await first.listEvents(baseline.scope);
  await first.close();
  await NodeFSP.appendFile(env.path, '{"entry":{"schemaVersion":');
  const restored = env.open();
  expect(await restored.listEvents(baseline.scope)).toEqual(events);
  const backup = (await NodeFSP.readdir(env.directory)).find((n) => n.startsWith("torn-"))!;
  expect(await NodeFSP.readFile(NodePath.join(env.directory, backup), "utf8")).toBe(
    '{"entry":{"schemaVersion":',
  );
  await restored.observe(changed("done"));
  expect(await restored.listEvents(baseline.scope)).toHaveLength(2);
});
it("refuses corruption in complete records and preserves the source", async () => {
  await using env = await setup();
  const first = env.open();
  await first.observe(baseline);
  await first.close();
  const text = await NodeFSP.readFile(env.path, "utf8");
  const frame = JSON.parse(text.trim());
  frame.entry.schemaVersion = 99;
  const damaged = JSON.stringify(frame) + "\n";
  await NodeFSP.writeFile(env.path, damaged);
  await expect(env.open().initialize()).rejects.toThrow("record 1");
  expect(await NodeFSP.readFile(env.path, "utf8")).toBe(damaged);
});
it("prevents a second writer from releasing the first writer's lease", async () => {
  await using env = await setup();
  const first = env.open();
  await first.initialize();
  const second = env.open();
  await expect(second.initialize()).rejects.toThrow("locked");
  await second.close();
  expect(await NodeFSP.readFile(NodePath.join(env.directory, ".writer.lock"), "utf8")).toContain(
    String(process.pid),
  );
  await first.observe(baseline);
  await first.close();
  expect(await env.open().initialize()).toEqual({ schemaVersion: 1, durable: true });
});

it("recovers a dead local writer and lets only one concurrent contender acquire its lease", async () => {
  await using env = await setup();
  const first = env.open();
  await first.observe(baseline);
  await first.close();
  await NodeFSP.writeFile(
    NodePath.join(env.directory, ".writer.lock"),
    JSON.stringify({ pid: 2147483647, owner: NodeCrypto.randomUUID(), host: NodeOS.hostname() }),
  );
  const left = env.open();
  const right = env.open();
  const attempts = await Promise.allSettled([left.initialize(), right.initialize()]);
  expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const winner = attempts[0]!.status === "fulfilled" ? left : right;
  await winner.observe(changed("review"));
  expect(await winner.listEvents(baseline.scope)).toHaveLength(1);
});
