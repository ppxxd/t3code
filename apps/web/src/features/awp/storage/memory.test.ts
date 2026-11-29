import { expect, it } from "vite-plus/test";
import { MemoryAwpStorage } from "./memory";
import type { AwpEvent, Observation } from "./contracts";

const at = "2026-11-30T10:00:00.000Z";
const base: Observation = {
  scope: "mock:team",
  source: "mock",
  observedAt: at,
  issues: [{ entityId: "jira:APP-1", status: "todo" }],
  pullRequests: [],
};
it("preserves ABA transitions at the same time and deduplicates delivery atomically", async () => {
  const history = new MemoryAwpStorage();
  await expect(history.observe(base)).rejects.toThrow("not initialized");
  await history.initialize();
  await history.observe(base);
  await history.observe({ ...base, issues: [{ entityId: "jira:APP-1", status: "review" }] });
  await history.observe(base);
  await history.observe({ ...base, issues: [{ entityId: "jira:APP-1", status: "review" }] });
  const events = await history.listEvents(base.scope);
  expect(events).toHaveLength(3);
  expect(new Set(events.map((e) => e.eventId)).size).toBe(3);
  expect(events.map((e) => e.revision)).toEqual([1, 2, 3]);
  expect(events.every((e) => e.observedAt === at && e.occurredAt === null)).toBe(true);
  await history.initialize();
  await history.appendEvents(events);
  expect(await history.listEvents(base.scope)).toEqual(events);
  const fresh = { ...events[0]!, eventId: "f".repeat(64) };
  await expect(history.appendEvents([fresh, { ...events[0]!, source: "mcp" }])).rejects.toThrow(
    "Conflicting",
  );
  expect(await history.listEvents(base.scope)).toEqual(events);
  // Consumers cannot mutate the storage's facts through returned objects.
  const copy = await history.listEvents(base.scope);
  Object.assign(copy[0]!, { scope: "tampered" });
  expect(await history.listEvents(base.scope)).toEqual(events);
});
it("isolates scopes and repositories and treats disappearance as unknown, not closed", async () => {
  const history = new MemoryAwpStorage();
  await history.initialize();
  const prs: Observation = {
    ...base,
    pullRequests: [
      { entityId: '["repo-a",1]', state: "open", reviewState: "pending" },
      { entityId: '["repo-b",1]', state: "open", reviewState: "pending" },
    ],
  };
  await history.observe(prs);
  await history.observe({ ...prs, pullRequests: [] });
  await history.observe({ ...prs, pullRequests: [{ ...prs.pullRequests[1]!, state: "merged" }] });
  const events = await history.listEvents(base.scope);
  expect(events).toHaveLength(1);
  expect(events[0]!.entityId).toBe('["repo-b",1]');
  await history.observe({ ...prs, scope: "mcp:team", source: "mcp" });
  expect(await history.listEvents("mcp:team")).toEqual([]);
  expect(await history.listEvents(base.scope)).toEqual(events);
});
it("rejects invalid times, schema versions, conflicts and aborted writes without changing the baseline", async () => {
  const history = new MemoryAwpStorage();
  await history.initialize();
  await history.observe(base);
  const changed: Observation = { ...base, issues: [{ entityId: "jira:APP-1", status: "done" }] };
  const controller = new AbortController();
  controller.abort();
  await expect(history.observe(changed, controller.signal)).rejects.toThrow();
  await expect(
    history.observe({ ...changed, observedAt: "2026-02-30T10:00:00Z" }),
  ).rejects.toThrow();
  await expect(
    history.observe({ ...changed, observedAt: "2026-11-30T10:00:00+03:00" }),
  ).rejects.toThrow();
  await expect(
    history.observe({ ...changed, issues: [...base.issues, ...changed.issues] }),
  ).rejects.toThrow("Conflicting");
  expect(await history.listEvents(base.scope)).toEqual([]);
  await history.observe(changed);
  const events = await history.listEvents(base.scope);
  expect(events).toHaveLength(1);
  const future = { ...events[0]!, schemaVersion: 2 } as unknown as AwpEvent;
  await expect(history.appendEvents([future])).rejects.toThrow();
  expect(await history.listEvents(base.scope)).toEqual(events);
});
