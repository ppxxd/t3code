import { expect, it } from "vite-plus/test";
import {
  historyImport,
  readHistory,
  validateHistoryPage,
  missingHistory,
} from "@t3tools/shared/awpHistory";
import { MemoryAwpStorage } from "./memory";
import { defaultSettings } from "../fixtures";
import { contextKey } from "./observation";
import type { HistoryPage, SourceTransition } from "../domain";
const range = { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" };
const completedAt = "2026-11-30T12:00:00.000Z";
const fact: SourceTransition = {
  system: "jira",
  sourceEventId: "change-17",
  revision: 17,
  occurredAt: "2026-11-20T10:00:00.000Z",
  key: "PLAT-1",
  project: "PLAT",
  board: defaultSettings.jiraBoards[0] ?? null,
  url: defaultSettings.jiraUrl + "/browse/PLAT-1",
  from: "todo",
  to: "in_progress",
};
const page = (events: readonly SourceTransition[] = [fact]): HistoryPage => ({
  ...range,
  cursor: null,
  nextCursor: null,
  complete: true,
  events,
});
it("reads all pages, deduplicates overlap and rejects partial, looping, foreign or conflicting history", async () => {
  const facts = await readHistory(defaultSettings, range, async ({ cursor }) =>
    cursor === null
      ? { ...page(), nextCursor: "next", complete: false }
      : { ...page(), cursor: "next" },
  );
  expect(facts).toEqual([fact]);
  for (const invalid of [
    { ...page(), complete: false },
    { ...page(), cursor: "wrong" },
    page([{ ...fact, occurredAt: range.to }]),
    page([{ ...fact, project: "OUT" }]),
    page([{ ...fact, board: "outside-board" }]),
    page([{ ...fact, url: "https://outside.invalid/browse/PLAT-1" }]),
  ])
    expect(() => validateHistoryPage(defaultSettings, { range, cursor: null }, invalid)).toThrow();
  await expect(
    readHistory(defaultSettings, range, async ({ cursor }) => ({
      ...page(),
      cursor,
      nextCursor: cursor === null ? "a" : cursor === "a" ? "b" : "a",
      complete: false,
    })),
  ).rejects.toThrow();
  await expect(
    readHistory(defaultSettings, range, async ({ cursor }) =>
      cursor === null
        ? { ...page(), nextCursor: "next", complete: false }
        : { ...page([{ ...fact, to: "done" }]), cursor },
    ),
  ).rejects.toThrow();
});
it("commits history and coverage atomically without changing the baseline, and preserves original retrieval times on repeats", async () => {
  const storage = new MemoryAwpStorage();
  await storage.initialize();
  const batch = historyImport(defaultSettings, range, [fact], completedAt);
  expect(batch.scope).toBe(contextKey(defaultSettings));
  const observation = {
    scope: batch.scope,
    source: "mock" as const,
    observedAt: completedAt,
    issues: [{ entityId: batch.events[0]!.entityId, status: "done" as const }],
    pullRequests: [],
  };
  await storage.observe(observation);
  await storage.importHistory(batch);
  const initial = await storage.listEvents(batch.scope);
  await storage.importHistory(
    historyImport(
      defaultSettings,
      { ...range, from: "2026-11-10T00:00:00.000Z" },
      [fact],
      "2026-12-01T12:00:00.000Z",
    ),
  );
  expect(await storage.listEvents(batch.scope)).toEqual(initial);
  await storage.observe(observation);
  expect(await storage.listEvents(batch.scope)).toEqual(initial);
  const before = await storage.listBackfills(batch.scope);
  await expect(storage.importHistory({ ...batch, events: [] })).rejects.toThrow("omitted");
  const other = { ...fact, sourceEventId: "change-18", revision: 18 };
  await expect(
    storage.importHistory(
      historyImport(defaultSettings, range, [other, { ...fact, to: "done" }], completedAt),
    ),
  ).rejects.toThrow("Conflicting");
  const controller = new AbortController();
  controller.abort();
  await expect(
    storage.importHistory(
      historyImport(defaultSettings, range, [other], completedAt),
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(await storage.listEvents(batch.scope)).toEqual(initial);
  expect(await storage.listBackfills(batch.scope)).toEqual(before);
  expect(await storage.listDailySnapshots(batch.scope)).toEqual([]);
  expect(await storage.listBackfills("outside")).toEqual([]);
  expect(missingHistory(range, before)).toEqual([]);
  expect(
    missingHistory({ from: "2026-10-30T00:00:00.000Z", to: "2026-12-02T00:00:00.000Z" }, before),
  ).toEqual([
    { from: "2026-10-30T00:00:00.000Z", to: range.from },
    { from: range.to, to: "2026-12-02T00:00:00.000Z" },
  ]);
});
