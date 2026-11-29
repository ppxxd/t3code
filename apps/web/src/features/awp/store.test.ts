import { describe, expect, it } from "vite-plus/test";
import { defaultSettings } from "./fixtures";
import type { PullRequest } from "./domain";
import { MockCodeReviewTool } from "./providers/codeReview";
import { MockProvider } from "./providers/mock";
import { McpAgentProvider } from "./providers/mcp";
import { createAwpStore } from "./store";

const now = Date.parse("2026-11-29T12:00:00Z");
const factory = (
  settings: typeof defaultSettings,
  receipts: ConstructorParameters<typeof MockProvider>[1],
) =>
  settings.provider === "mock"
    ? new MockProvider(settings, receipts, new MockCodeReviewTool(), 0, now)
    : new McpAgentProvider(settings);
const memoryStorage = () => {
  let value: string | null = null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
};
describe("AWP refresh and persistence", () => {
  it("restores cache and local review actions after a reload and refresh", async () => {
    const storage = memoryStorage();
    const store = createAwpStore(storage, factory);
    await store.getState().refresh();
    const pr = store.getState().snapshot!.pullRequests[0]!;
    await store.getState().decide(pr, "approve", "Готово");
    const restored = createAwpStore(storage, factory);
    expect(restored.getState().snapshot!.pullRequests[0]!.reviewState).toBe("approved");
    await restored.getState().refresh();
    expect(restored.getState().snapshot!.pullRequests[0]!.reviewState).toBe("approved");
    expect(restored.getState().receipts).toHaveLength(1);
  });
  it("retains the last successful snapshot on errors and recovers", async () => {
    const store = createAwpStore(undefined, factory);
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
  });
  it("isolates Mock and MCP caches and restores the matching scope", async () => {
    const store = createAwpStore(undefined, factory);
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
    const pending = Promise.withResolvers<readonly PullRequest[]>();
    const started = Promise.withResolvers<void>();
    const store = createAwpStore(undefined, (settings, receipts) => {
      const provider = factory(settings, receipts);
      provider.getPullRequests = () => {
        started.resolve();
        return pending.promise;
      };
      return provider;
    });
    const refreshing = store.getState().refresh();
    await started.promise;
    store.getState().saveSettings({ ...defaultSettings, repositories: [] });
    pending.resolve([]);
    await refreshing;
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().settings.repositories).toEqual([]);
    expect(store.getState().loading).toBe(false);
  });
  it("handles malformed or unavailable local storage without crashing", async () => {
    const store = createAwpStore(
      {
        getItem: () => "invalid-json",
        setItem: () => {
          throw new Error("quota");
        },
      },
      factory,
    );
    expect(store.getState().storageWarning).not.toBeNull();
    await store.getState().refresh();
    expect(store.getState().snapshot).not.toBeNull();
    expect(store.getState().storageWarning).toContain("Не удалось сохранить");
  });
});
