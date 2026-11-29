import { expect, it } from "vite-plus/test";
import { defaultSettings } from "../fixtures";
import { BrowserSettingsRepository, BROWSER_KEY } from "./browser";

const legacyKey = "workdesk.awp.v1";
function setup() {
  const values = new Map<string, string>();
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
  };
}
it("migrates settings and compact artifacts, removes raw cache only after a verified write", () => {
  const { values, storage } = setup();
  const old = JSON.stringify({
    version: 1,
    settings: defaultSettings,
    cache: [{ snapshot: { secret: "DIFF-CONTENT" } }],
    receipts: [
      {
        id: "r1",
        prId: "p1",
        headSha: "sha",
        kind: "comment",
        body: "PRIVATE-COMMENT",
        inline: null,
        createdAt: "2026-11-30T10:00:00Z",
        source: "mock",
      },
    ],
    reports: [
      {
        prId: "real-pr",
        headSha: "real-sha",
        generatedAt: "2026-11-30T10:00:00Z",
        source: "google",
        what: "Real summary",
        why: "PRIVATE-CODE",
        how: "PRIVATE-CODE",
        blockers: [],
        findings: [],
      },
      {
        prId: "p1",
        headSha: "sha",
        generatedAt: "2026-11-30T10:00:00Z",
        source: "mock",
        what: "Краткое резюме",
        why: "PRIVATE-CODE",
        how: "PRIVATE-CODE",
        blockers: [],
        findings: [
          {
            id: "f1",
            severity: "warning",
            file: "private.ts",
            line: 1,
            title: "Finding",
            body: "PRIVATE-CODE",
            suggestion: "PRIVATE-CODE",
          },
        ],
      },
    ],
  });
  values.set(legacyKey, old);
  const repo = new BrowserSettingsRepository(storage);
  const data = repo.load()!;
  expect(data.settings).toEqual(defaultSettings);
  expect(data.reviews[1]).toMatchObject({
    findingsCount: 1,
    summary: "Краткое резюме",
    repository: "legacy:unknown",
    scope: JSON.stringify(["legacy", "mock"]),
  });
  expect(data.reviews).toHaveLength(2);
  expect(data.reviews[0]!.scope).toBe(JSON.stringify(["legacy", "mcp"]));
  expect(data.receipts[0]!.scope).toBe(JSON.stringify(["legacy", "mock"]));
  expect(values.get(legacyKey)).toBe(old);
  repo.save(data);
  expect(values.has(legacyKey)).toBe(false);
  const current = values.get(BROWSER_KEY)!;
  expect(current).not.toContain("DIFF-CONTENT");
  expect(current).not.toContain("PRIVATE-COMMENT");
  expect(current).not.toContain("PRIVATE-CODE");
  expect(new BrowserSettingsRepository(storage).load()).toEqual(data);
});
it("retains the legacy source when quota or verification fails", () => {
  const { values, storage } = setup();
  const old = JSON.stringify({
    version: 1,
    settings: defaultSettings,
    cache: [],
    receipts: [],
    reports: [],
  });
  values.set(legacyKey, old);
  const repo = new BrowserSettingsRepository({
    ...storage,
    setItem: () => {
      throw new Error("quota");
    },
  });
  const data = repo.load()!;
  expect(() => repo.save(data)).toThrow("quota");
  expect(values.get(legacyKey)).toBe(old);
  const failedVerification = new BrowserSettingsRepository({ ...storage, setItem: () => {} });
  const retry = failedVerification.load()!;
  expect(() => failedVerification.save(retry)).toThrow("verification");
  expect(values.get(legacyKey)).toBe(old);
});
it.each([
  { key: legacyKey, value: "broken-json" },
  { key: BROWSER_KEY, value: '{"schemaVersion":99}' },
])("preserves invalid $key and refuses later writes", ({ key, value }) => {
  const { values, storage } = setup();
  values.set(key, value);
  const repo = new BrowserSettingsRepository(storage);
  expect(() => repo.load()).toThrow();
  expect(() =>
    repo.save({ schemaVersion: 2, settings: defaultSettings, reviews: [], receipts: [] }),
  ).toThrow("preserved");
  expect(values.get(key)).toBe(value);
});
