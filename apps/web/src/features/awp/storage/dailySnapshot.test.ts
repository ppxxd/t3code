import { expect, it } from "vite-plus/test";
import { createFixtures, defaultSettings } from "../fixtures";
import { mapRelease, mapTeam } from "../mapping";
import type { Snapshot } from "../domain";
import { dailySnapshot } from "./dailySnapshot";
import { MemoryAwpStorage } from "./memory";
import { observation } from "./observation";

const time = Date.parse("2026-11-30T12:00:00.000Z");
function fixture(): Snapshot {
  const data = createFixtures(defaultSettings, time);
  return {
    myIssues: data.issues,
    pullRequests: data.pullRequests,
    team: mapTeam(defaultSettings, data.issues, data.pullRequests),
    releases: data.releases.map((r) => mapRelease(r, data.issues, defaultSettings.team, time)),
    updatedAt: "2026-11-30T12:00:00.000Z",
  };
}
it("builds compact daily aggregates without counting overlapping issues more than once", () => {
  const live = fixture();
  const daily = dailySnapshot(defaultSettings, live);
  const todo = live.myIssues.filter((issue) => issue.status === "todo");
  expect(daily.backlog.observedIssueCount).toBe(live.myIssues.length);
  expect(daily.backlog.total).toBe(todo.length);
  expect(daily.backlog.byPriority.high).toBe(
    todo.filter((issue) => issue.priority === "high").length,
  );
  expect(daily.releases[0]).toMatchObject({
    total: live.releases[0]!.total,
    counts: live.releases[0]!.counts,
  });
  const serialized = JSON.stringify(daily);
  for (const issue of live.myIssues) {
    expect(serialized).not.toContain(issue.key);
    expect(serialized).not.toContain(issue.title);
  }
  expect(serialized).not.toContain('"issues"');
  expect(() =>
    dailySnapshot(defaultSettings, {
      ...live,
      myIssues: [
        ...live.myIssues,
        { ...live.myIssues[0]!, priority: live.myIssues[0]!.priority === "high" ? "low" : "high" },
      ],
    }),
  ).toThrow("Conflicting");
});
it("captures observation and daily totals atomically, replaces same-day changes and rejects stale or invalid writes", async () => {
  const storage = new MemoryAwpStorage();
  await storage.initialize();
  const live = fixture();
  const base = observation(defaultSettings, live);
  const daily = dailySnapshot(defaultSettings, live);
  await storage.capture(base, daily);
  const revision = storage.revision;
  const unchanged = { ...base, observedAt: "2026-11-30T15:00:00.000Z" };
  await storage.capture(unchanged, { ...daily, observedAt: unchanged.observedAt });
  expect(storage.revision).toBe(revision);
  const next = { ...daily, observedAt: unchanged.observedAt, releases: [] };
  await storage.capture(unchanged, next);
  expect(await storage.listDailySnapshots(base.scope)).toEqual([next]);
  const changed = {
    ...base,
    issues: [
      {
        ...base.issues[0]!,
        status: base.issues[0]!.status === "done" ? ("todo" as const) : ("done" as const),
      },
    ],
  };
  await expect(storage.capture(changed, daily)).rejects.toThrow("older");
  await expect(storage.capture(changed, { ...daily, date: "2026-11-29" })).rejects.toThrow();
  await expect(
    storage.capture(changed, { ...daily, backlog: { ...daily.backlog, total: 999 } }),
  ).rejects.toThrow();
  const controller = new AbortController();
  controller.abort();
  await expect(storage.capture(changed, daily, controller.signal)).rejects.toThrow();
  expect(await storage.listEvents(base.scope)).toEqual([]);
  expect(await storage.listDailySnapshots(base.scope)).toEqual([next]);
  const tomorrow = { ...base, observedAt: "2026-12-01T00:00:00.000Z" };
  await storage.capture(tomorrow, {
    ...daily,
    date: "2026-12-01",
    observedAt: tomorrow.observedAt,
  });
  expect((await storage.listDailySnapshots(base.scope)).map((s) => s.date)).toEqual([
    "2026-11-30",
    "2026-12-01",
  ]);
  expect(await storage.listDailySnapshots("another-scope")).toEqual([]);
  expect(await storage.listEvents(base.scope)).toEqual([]);
});
