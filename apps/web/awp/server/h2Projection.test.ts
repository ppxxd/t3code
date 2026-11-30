// @effect-diagnostics nodeBuiltinImport:off - Real JVM/H2 integration with an isolated journal and private pipes.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";
import { H2Projection } from "./h2Projection";
import { FileAwpStorage } from "./fileStorage";
import type { Observation, ReviewArtifact, DailySnapshot } from "@t3tools/contracts/awp";

const observation: Observation = {
  scope: "mock:команда\tSQL'",
  source: "mock",
  observedAt: "2026-11-30T12:00:00.000Z",
  issues: [{ entityId: "APP-1", status: "todo" }],
  pullRequests: [],
};
const review: ReviewArtifact = {
  schemaVersion: 1,
  scope: observation.scope,
  source: "mock",
  sensitivity: "internal",
  id: "report-1",
  prId: "pr-1",
  repository: "repo",
  headSha: "sha",
  createdAt: observation.observedAt,
  verdict: "clear",
  findingsCount: 0,
  blockersCount: 0,
  summary: "Итог\nс табуляцией\tи SQL ' ;",
};
async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-h2-journal-"));
  const stores: FileAwpStorage[] = [];
  return {
    directory,
    open(projection = new H2Projection()) {
      const storage = new FileAwpStorage(directory, projection);
      stores.push(storage);
      return storage;
    },
    async [Symbol.asyncDispose]() {
      await Promise.allSettled(stores.map((store) => store.close()));
      await NodeFSP.rm(directory, { recursive: true, force: true });
    },
  };
}
it("rebuilds real H2 from JSONL across JVM restarts without duplicating events, reviews or requests", async () => {
  await using env = await setup();
  const first = env.open();
  await first.initialize();
  const request = {
    requestId: NodeCrypto.randomUUID(),
    command: { type: "observe" as const, observation },
  };
  await first.mutate(request);
  await first.observe({ ...observation, issues: [{ entityId: "APP-1", status: "review" }] });
  await first.saveReview(review);
  const events = await first.listEvents(observation.scope);
  expect(events).toHaveLength(1);
  await first.appendEvents(events);
  await first.saveReview({ ...review, summary: "Обновлено" });
  await first.saveReview({ ...review, scope: "another-scope" });
  await first.close();
  const journal = NodePath.join(env.directory, "journal.jsonl");
  const bytes = await NodeFSP.readFile(journal);
  const second = env.open();
  await second.initialize();
  expect(await NodeFSP.readFile(journal)).toEqual(bytes);
  expect(await second.listEvents(observation.scope)).toEqual(events);
  expect(await second.listReviews(observation.scope)).toEqual([
    { ...review, summary: "Обновлено" },
  ]);
  expect(await second.listReviews("another-scope")).toEqual([
    { ...review, scope: "another-scope" },
  ]);
  expect(await second.listEvents("absent")).toEqual([]);
  await second.mutate(request);
  expect(await NodeFSP.readFile(journal)).toEqual(bytes);
  await second.observe({ ...observation, issues: [{ entityId: "APP-1", status: "review" }] });
  await second.observe({ ...observation, issues: [{ entityId: "APP-1", status: "done" }] });
  expect((await second.listEvents(observation.scope)).map((event) => event.revision)).toEqual([
    1, 2,
  ]);
  const beforeConflict = await NodeFSP.readFile(journal);
  await expect(
    second.appendEvents([{ ...events[0]!, entityId: "conflicting-entity" }]),
  ).rejects.toThrow("Conflicting");
  expect(await NodeFSP.readFile(journal)).toEqual(beforeConflict);
  await second.close();
  const third = env.open();
  expect(await third.listEvents(observation.scope)).toHaveLength(2);
  expect(await third.listReviews(observation.scope)).toHaveLength(1);
});
it("keeps a committed journal record after projection failure and restores it on restart", async () => {
  await using env = await setup();
  const projection = new H2Projection();
  const first = env.open(projection);
  await first.observe(observation);
  projection.sync = async () => {
    throw new Error("Projection unavailable");
  };
  await expect(first.saveReview(review)).rejects.toThrow("journal committed");
  await expect(first.listReviews(observation.scope)).rejects.toThrow("restart");
  await first.close();
  const second = env.open();
  expect(await second.listReviews(observation.scope)).toEqual([review]);
  await second.saveReview(review);
  expect(await second.listReviews(observation.scope)).toEqual([review]);
});
it("queries SQL state and rolls back an invalid scope replacement atomically", async () => {
  const projection = new H2Projection();
  try {
    await projection.initialize();
    await projection.sync(observation.scope, [], [review]);
    expect(await projection.listReviews(observation.scope)).toEqual([review]);
    await expect(projection.sync(observation.scope, [], [review, review])).rejects.toThrow(
      "query failed",
    );
    expect(await projection.listReviews(observation.scope)).toEqual([review]);
  } finally {
    await projection.close();
  }
});

it("initializes H2 before dev/preview access and awaits JVM and journal cleanup on close", async () => {
  const { createServer, preview } = await import("vite-plus");
  const { awpStoragePlugin } = await import("./storagePlugin");
  await using env = await setup();
  const previous = process.env.AWP_DATA_DIR;
  process.env.AWP_DATA_DIR = env.directory;
  try {
    const first = env.open();
    await first.saveReview(review);
    await first.close();
    const config = {
      configFile: false as const,
      root: env.directory,
      mode: "development",
      logLevel: "silent" as const,
      server: { port: 0, host: "127.0.0.1", strictPort: false },
      preview: { port: 0, host: "127.0.0.1", strictPort: false },
    };
    const dev = await createServer({ ...config, plugins: [awpStoragePlugin()] });
    try {
      await dev.listen();
    } finally {
      await dev.close();
    }
    await expect(NodeFSP.access(NodePath.join(env.directory, ".writer.lock"))).rejects.toThrow();
    const production = await preview({ ...config, plugins: [awpStoragePlugin()] });
    try {
      const address = production.httpServer.address();
      if (!address || typeof address === "string") throw new Error("No HTTP address");
      const origin = `http://127.0.0.1:${address.port}`;
      const session = (await (
        await fetch(origin + "/api/awp/session", { headers: { "x-awp-client": "1" } })
      ).json()) as { token: string };
      const response = await fetch(origin + "/api/awp/storage", {
        method: "POST",
        headers: { "content-type": "application/json", "x-awp-token": session.token },
        body: JSON.stringify({ method: "listReviews", scope: observation.scope }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ schemaVersion: 1, data: [review] });
    } finally {
      await production.close();
    }
    await expect(NodeFSP.access(NodePath.join(env.directory, ".writer.lock"))).rejects.toThrow();
  } finally {
    if (previous === undefined) delete process.env.AWP_DATA_DIR;
    else process.env.AWP_DATA_DIR = previous;
  }
});

it("restores daily snapshots from JSONL into H2 with one row per UTC day and no duplicate totals", async () => {
  await using env = await setup();
  const first = env.open();
  const daily: DailySnapshot = {
    schemaVersion: 1,
    scope: observation.scope,
    source: "mock",
    sensitivity: "internal",
    date: "2026-11-30",
    observedAt: observation.observedAt,
    releases: [
      {
        releaseId: "release-1",
        project: "APP",
        name: "Релиз 1",
        targetDate: null,
        total: 1,
        counts: { todo: 1, in_progress: 0, review: 0, done: 0, blocked: 0 },
        blockers: 0,
        unassigned: 0,
      },
    ],
    backlog: {
      coverage: "observed_todo",
      observedIssueCount: 1,
      total: 1,
      unassigned: 0,
      byPriority: { critical: 0, high: 1, medium: 0, low: 0 },
    },
  };
  await first.capture(observation, daily);
  await first.capture(observation, daily);
  const later = {
    ...daily,
    observedAt: "2026-11-30T23:59:59.000Z",
    backlog: { ...daily.backlog, unassigned: 1 },
  };
  await first.capture({ ...observation, observedAt: later.observedAt }, later);
  const tomorrow = { ...daily, date: "2026-12-01", observedAt: "2026-12-01T00:00:00.000Z" };
  await first.capture({ ...observation, observedAt: tomorrow.observedAt }, tomorrow);
  await first.close();
  const path = NodePath.join(env.directory, "journal.jsonl");
  const bytes = await NodeFSP.readFile(path);
  const second = env.open();
  expect(await second.listDailySnapshots(observation.scope)).toEqual([later, tomorrow]);
  expect(await second.listDailySnapshots("another")).toEqual([]);
  expect(await NodeFSP.readFile(path)).toEqual(bytes);
  await second.capture({ ...observation, observedAt: tomorrow.observedAt }, tomorrow);
  expect(await second.listDailySnapshots(observation.scope)).toHaveLength(2);
  const frames = (await NodeFSP.readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(frames.filter((frame) => frame.entry.command?.type === "capture")).toHaveLength(3);
});

it("replays imported source history and completed intervals into H2 across restarts without duplicates", async () => {
  const { historyImport } = await import("@t3tools/shared/awpHistory");
  const { defaultSettings } = await import("../../src/features/awp/fixtures");
  const { MockProvider } = await import("../../src/features/awp/providers/mock");
  const { readHistory } = await import("@t3tools/shared/awpHistory");
  const provider = new MockProvider(defaultSettings, [], undefined, 0);
  const range = { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" };
  const facts = await readHistory(defaultSettings, range, (input) => provider.getHistory(input));
  const batch = historyImport(defaultSettings, range, facts, "2026-11-30T12:00:00.000Z");
  await using env = await setup();
  const first = env.open();
  await first.importHistory(batch);
  await first.close();
  const second = env.open();
  const original = await second.listEvents(batch.scope);
  expect(original).toHaveLength(2);
  expect(await second.listBackfills(batch.scope)).toHaveLength(1);
  await second.importHistory(
    historyImport(defaultSettings, range, facts, "2026-12-01T12:00:00.000Z"),
  );
  expect(await second.listEvents(batch.scope)).toEqual(original);
  expect(await second.listBackfills(batch.scope)).toHaveLength(1);
  expect(await second.listDailySnapshots(batch.scope)).toEqual([]);
  await second.close();
  expect(await env.open().listEvents(batch.scope)).toEqual(original);
});
