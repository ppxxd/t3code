import { expect, it } from "vite-plus/test";
import { createAwpStore } from "./store";
import { createFixtures, defaultSettings } from "./fixtures";
import { MemoryAwpStorage } from "./storage/memory";
import type { PublicationInput, PublicationPreview, ActionReceipt } from "./domain";
const settings = { ...defaultSettings, provider: "mcp" as const };
const pr = createFixtures(settings, Date.parse("2026-12-01T10:00:00Z")).pullRequests.find(
  (r) => r.state === "open",
)!;
it("keeps preparation separate from sending and applies a retried receipt only once", async () => {
  let writes = 0;
  let input: PublicationInput | undefined;
  const store = createAwpStore({
    autoBackfill: false,
    storage: new MemoryAwpStorage(),
    settingsRepository: {
      load: () => ({ schemaVersion: 2, settings, reviews: [], receipts: [] }),
      save: () => {},
    },
    publicationTool: {
      prepare: async (_settings, raw) => {
        input = raw;
        return {
          token: "plan",
          expiresAt: "2026-12-01T10:05:00Z",
          input: raw,
          baseSha: "b".repeat(40),
          actor: settings.gitLogin,
          url: pr.url,
        } satisfies PublicationPreview;
      },
      confirm: async () => {
        writes++;
        return {
          id: "42",
          prId: pr.id,
          headSha: pr.headSha,
          kind: "comment",
          body: input!.body,
          inline: null,
          createdAt: "2026-12-01T10:00:00Z",
          source: "mcp",
          url: pr.url + "#pullrequestreview-42",
        } satisfies ActionReceipt;
      },
    },
  });
  store.setState({
    snapshot: {
      pullRequests: [pr],
      team: [],
      myIssues: [],
      releases: [],
      updatedAt: "2026-12-01T10:00:00Z",
    },
  });
  const comment = { prId: pr.id, headSha: pr.headSha, body: "A comment", inline: null };
  expect(await store.getState().comment(comment)).toBe(false);
  expect(writes).toBe(0);
  expect(store.getState().publication?.input.body).toBe(comment.body);
  store.getState().cancelPublication();
  expect(writes).toBe(0);
  await store.getState().comment(comment);
  expect(await store.getState().confirmPublication()).toBe(true);
  expect(store.getState().snapshot!.pullRequests[0]!.commentCount).toBe(pr.commentCount + 1);
  await store.getState().comment(comment);
  await store.getState().confirmPublication();
  expect(store.getState().receipts).toHaveLength(1);
  expect(store.getState().snapshot!.pullRequests[0]!.commentCount).toBe(pr.commentCount + 1);
  await store.getState().comment(comment);
  store.getState().saveSettings({ ...settings, gitLogin: "other" });
  expect(store.getState().publication).toBeNull();
});
