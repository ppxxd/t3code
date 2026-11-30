import { describe, expect, it } from "vite-plus/test";
import { defaultSettings } from "./fixtures";
import type { PullRequest } from "./domain";
import { MockCodeReviewTool } from "./providers/codeReview";
import { MockProvider } from "./providers/mock";
import { McpAgentProvider } from "./providers/mcp";
import { createAwpStore } from "./store";
import { BrowserSettingsRepository, BROWSER_KEY } from "./storage/browser";
import { MemoryAwpStorage } from "./storage/memory";
import { contextKey } from "./storage/observation";

const now = Date.parse("2026-11-29T12:00:00Z");
const factory = (
  settings: typeof defaultSettings,
  receipts: ConstructorParameters<typeof MockProvider>[1],
) =>
  settings.provider === "mock"
    ? new MockProvider(settings, receipts, new MockCodeReviewTool(), 0, now)
    : new McpAgentProvider(settings);
const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, next: string) => {
      values.set(key, next);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
};
describe("AWP refresh and persistence", () => {
  it("keeps raw snapshots in memory and restores compact local actions after reload", async () => {
    const storage = memoryStorage();
    const store = createAwpStore({
      autoBackfill: false,
      settingsRepository: new BrowserSettingsRepository(storage),
      providerFactory: factory,
      now: () => now,
    });
    await store.getState().refresh();
    const pr = store.getState().snapshot!.pullRequests[0]!;
    await store.getState().decide(pr, "approve", "Готово");
    const restored = createAwpStore({
      autoBackfill: false,
      settingsRepository: new BrowserSettingsRepository(storage),
      providerFactory: factory,
      now: () => now,
    });
    expect(restored.getState().snapshot).toBeNull();
    expect(storage.getItem(BROWSER_KEY)).not.toContain("Готово");
    expect(storage.getItem(BROWSER_KEY)).not.toContain('"cache"');
    await restored.getState().refresh();
    expect(restored.getState().snapshot!.pullRequests[0]!.reviewState).toBe("approved");
    expect(restored.getState().receipts).toHaveLength(1);
  });
  it("retains the last successful snapshot on errors and recovers", async () => {
    const store = createAwpStore({ autoBackfill: false, providerFactory: factory, now: () => now });
    await store.getState().refresh();
    const snapshot = store.getState().snapshot;
    store.getState().saveSettings({ ...defaultSettings, mockFailure: true });
    await store.getState().refresh();
    expect(store.getState().snapshot).toBe(snapshot);
    expect(store.getState().error).toContain("Демонстрационная ошибка");
    expect(store.getState().loading).toBe(false);
    store.getState().saveSettings(defaultSettings);
    await store.getState().refresh();
    expect(store.getState().error).toBeNull();
    expect(store.getState().snapshot).not.toBe(snapshot);
    expect(store.getState().historyLoading).toBe(false);
  });
  it("isolates Mock and MCP caches and restores the matching scope", async () => {
    const store = createAwpStore({ autoBackfill: false, providerFactory: factory, now: () => now });
    await store.getState().refresh();
    const mockSnapshot = store.getState().snapshot;
    store.getState().saveSettings({ ...defaultSettings, provider: "mcp" });
    expect(store.getState().snapshot).toBeNull();
    await store.getState().refresh();
    expect(store.getState().error).toContain("MCP ещё не подключён");
    expect(store.getState().snapshot).toBeNull();
    store.getState().saveSettings(defaultSettings);
    expect(store.getState().snapshot).toBe(mockSnapshot);
  });
  it("discards an old refresh when settings change while the provider is running", async () => {
    const history = new MemoryAwpStorage();
    const pending = Promise.withResolvers<readonly PullRequest[]>();
    const started = Promise.withResolvers<void>();
    const store = createAwpStore({
      autoBackfill: false,
      storage: history,
      providerFactory: (settings, receipts) => {
        const provider = factory(settings, receipts);
        provider.getPullRequests = () => {
          started.resolve();
          return pending.promise;
        };
        return provider;
      },
    });
    const refreshing = store.getState().refresh();
    await started.promise;
    store.getState().saveSettings({ ...defaultSettings, repositories: [] });
    pending.resolve([]);
    await refreshing;
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().settings.repositories).toEqual([]);
    expect(store.getState().loading).toBe(false);
    expect(await history.listEvents(contextKey(defaultSettings))).toEqual([]);
  });
  it("handles malformed or unavailable local storage without crashing", async () => {
    const store = createAwpStore({
      autoBackfill: false,
      settingsRepository: new BrowserSettingsRepository({
        getItem: () => "invalid-json",
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {
          throw new Error("must not remove");
        },
      }),
      providerFactory: factory,
    });
    expect(store.getState().storageWarning).not.toBeNull();
    await store.getState().refresh();
    expect(store.getState().snapshot).not.toBeNull();
    expect(store.getState().storageWarning).toContain("Не удалось сохранить");
  });
});

it("expires L0 with an injected clock and isolates scoped actions", async () => {
  let clock = now;
  const store = createAwpStore({
    autoBackfill: false,
    providerFactory: factory,
    now: () => clock,
    cacheTtlMs: 1000,
  });
  await store.getState().refresh();
  const pr = store.getState().snapshot!.pullRequests[0]!;
  await store.getState().decide(pr, "approve", "approved");
  clock += 1000;
  store.getState().checkCache();
  expect(store.getState().stale).toBe(true);
  store.getState().saveSettings({ ...defaultSettings, jiraLogin: "another-user" });
  expect(store.getState().snapshot).toBeNull();
  expect(store.getState().receipts).toEqual([]);
  store.getState().saveSettings(defaultSettings);
  expect(store.getState().stale).toBe(true);
  expect(store.getState().receipts).toHaveLength(1);
  await store.getState().refresh();
  expect(store.getState().stale).toBe(false);
});

it("initializes once before provider reads, retries startup failure, and preserves history", async () => {
  const history = new MemoryAwpStorage();
  const initialize = history.initialize.bind(history);
  let attempts = 0;
  let reads = 0;
  history.initialize = async () => {
    attempts++;
    if (attempts === 1) throw new Error("database unavailable");
    return initialize();
  };
  const store = createAwpStore({
    autoBackfill: false,
    storage: history,
    providerFactory: (settings, receipts) => {
      reads++;
      return factory(settings, receipts);
    },
  });
  await store.getState().refresh();
  expect(reads).toBe(0);
  expect(store.getState().storageReady).toBe(false);
  expect(store.getState().storageWarning).toContain("database unavailable");
  await store.getState().refresh();
  await store.getState().refresh();
  expect(store.getState().storageReady).toBe(true);
  expect(attempts).toBe(2);
  expect(reads).toBe(2);
});

it("records only successful changed observations and saves compact review artifacts", async () => {
  const history = new MemoryAwpStorage();
  let state: PullRequest["state"] = "open";
  const store = createAwpStore({
    autoBackfill: false,
    storage: history,
    now: () => now,
    providerFactory: (settings, receipts) => {
      const provider = factory(settings, receipts);
      const read = provider.getPullRequests.bind(provider);
      provider.getPullRequests = async (options) =>
        (await read(options)).map((pr) => ({ ...pr, state }));
      provider.getTeamActivity = async () => [];
      return provider;
    },
  });
  await store.getState().refresh();
  const scope = contextKey(defaultSettings);
  expect(await history.listEvents(scope)).toEqual([]);
  const pr = store.getState().snapshot!.pullRequests.find((p) => p.state === "open")!;
  expect(await store.getState().runReview(pr)).toBe(true);
  const artifacts = await history.listReviews(scope);
  expect(artifacts).toHaveLength(1);
  expect(artifacts[0]).toHaveProperty("headSha", pr.headSha);
  expect(artifacts[0]).not.toHaveProperty("findings");
  expect(artifacts[0]).not.toHaveProperty("files");
  state = "merged";
  await store.getState().refresh();
  const events = await history.listEvents(scope);
  expect(events.length).toBeGreaterThan(0);
  await store.getState().refresh();
  expect(await history.listEvents(scope)).toEqual(events);
  store.getState().saveSettings({ ...defaultSettings, mockFailure: true });
  await store.getState().refresh();
  expect(await history.listEvents(scope)).toEqual(events);
});

it("restores history before provider reads and keeps newer durable reviews over browser copies", async () => {
  const storage = new MemoryAwpStorage();
  await storage.initialize();
  const scope = contextKey(defaultSettings);
  const old = {
    schemaVersion: 1 as const,
    scope,
    source: "mock" as const,
    sensitivity: "internal" as const,
    id: "r",
    prId: "p",
    repository: "repo",
    headSha: "sha",
    createdAt: "2026-11-29T12:00:00Z",
    verdict: "clear" as const,
    findingsCount: 0,
    blockersCount: 0,
    summary: "old browser copy",
  };
  const recent = { ...old, createdAt: "2026-11-30T12:00:00Z", summary: "new server summary" };
  await storage.saveReview(recent);
  await storage.observe({
    scope,
    source: "mock",
    observedAt: "2026-11-30T12:00:00Z",
    issues: [{ entityId: "APP-1", status: "todo" }],
    pullRequests: [],
  });
  await storage.observe({
    scope,
    source: "mock",
    observedAt: "2026-11-30T12:00:00Z",
    issues: [{ entityId: "APP-1", status: "done" }],
    pullRequests: [],
  });
  const store = createAwpStore({
    autoBackfill: false,
    storage,
    settingsRepository: {
      load: () => ({ schemaVersion: 2, settings: defaultSettings, receipts: [], reviews: [old] }),
      save: () => {},
    },
  });
  await store.getState().initialize();
  expect(store.getState().snapshot).toBeNull();
  expect(store.getState().events).toHaveLength(1);
  expect(store.getState().reviewHistory).toEqual([recent]);
  expect(await storage.listReviews(scope)).toEqual([recent]);
});

it("captures daily totals on successful Refresh, skips failed reads and reloads history independently of live data", async () => {
  const storage = new MemoryAwpStorage();
  let clock = now;
  const store = createAwpStore({
    autoBackfill: false,
    storage,
    providerFactory: factory,
    now: () => clock,
  });
  await store.getState().refresh();
  await store.getState().refresh();
  expect(store.getState().dailySnapshots).toHaveLength(1);
  const first = store.getState().dailySnapshots[0]!;
  clock += 24 * 60 * 60_000;
  await store.getState().refresh();
  expect(store.getState().dailySnapshots.map((s) => s.date)).toEqual(["2026-11-29", "2026-11-30"]);
  store.getState().saveSettings({ ...defaultSettings, mockFailure: true });
  clock += 24 * 60 * 60_000;
  await store.getState().refresh();
  expect(await storage.listDailySnapshots(contextKey(defaultSettings))).toHaveLength(2);
  const restored = createAwpStore({ autoBackfill: false, storage, providerFactory: factory });
  await restored.getState().initialize();
  expect(restored.getState().snapshot).toBeNull();
  expect(restored.getState().dailySnapshots[0]).toEqual(first);
  restored.getState().saveSettings({ ...defaultSettings, jiraLogin: "another" });
  expect(restored.getState().dailySnapshots).toEqual([]);
  await restored.getState().loadHistory();
  expect(restored.getState().dailySnapshots).toEqual([]);
});

it("automatically backfills only uncovered completed days and retains live data on failed pagination", async () => {
  const storage = new MemoryAwpStorage();
  let calls = 0;
  let fail = false;
  const store = createAwpStore({
    storage,
    autoBackfill: true,
    now: () => now,
    providerFactory: (settings, receipts) => {
      const provider = factory(settings, receipts);
      const history = provider.getHistory.bind(provider);
      provider.getHistory = async (input, options) => {
        calls++;
        if (fail) throw new Error("History unavailable");
        return history(input, options);
      };
      return provider;
    },
  });
  await store.getState().refresh();
  expect(store.getState().backfillHistory).toHaveLength(1);
  expect(store.getState().events.filter((e) => e.evidence)).toHaveLength(2);
  const firstCalls = calls;
  await store.getState().refresh();
  expect(calls).toBe(firstCalls);
  fail = true;
  const requested = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-10T00:00:00.000Z" };
  expect(await store.getState().backfill(requested)).toBe(false);
  expect(store.getState().snapshot).not.toBeNull();
  expect(store.getState().backfillHistory).toHaveLength(1);
  expect(store.getState().operation).toBeNull();
  const unavailable = createAwpStore({
    autoBackfill: true,
    now: () => now,
    providerFactory: (settings, receipts) => {
      const provider = factory(settings, receipts);
      provider.getHistory = async () => {
        throw new Error("History unavailable");
      };
      return provider;
    },
  });
  await unavailable.getState().refresh();
  expect(unavailable.getState().snapshot).not.toBeNull();
  expect(unavailable.getState().error).toBeNull();
  expect(unavailable.getState().historyError).toContain("History unavailable");
  expect(unavailable.getState().backfillHistory).toEqual([]);
});

it("cancels manual history retrieval before commit and preserves completed coverage", async () => {
  const storage = new MemoryAwpStorage();
  const started = Promise.withResolvers<void>(),
    gate = Promise.withResolvers<void>();
  const store = createAwpStore({
    storage,
    autoBackfill: false,
    now: () => now,
    providerFactory: (settings, receipts) => {
      const provider = factory(settings, receipts);
      const history = provider.getHistory.bind(provider);
      provider.getHistory = async (input, options) => {
        started.resolve();
        await gate.promise;
        return history(input, options);
      };
      return provider;
    },
  });
  const pending = store
    .getState()
    .backfill({ from: "2026-11-01T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z" });
  await started.promise;
  store.getState().cancelBackfill();
  gate.resolve();
  expect(await pending).toBe(false);
  expect(await storage.listBackfills(contextKey(defaultSettings))).toEqual([]);
  expect(await storage.listEvents(contextKey(defaultSettings))).toEqual([]);
  expect(store.getState().operation).toBeNull();
});
