import * as Schema from "effect/Schema";
import { ActionReceipt, ReviewReport, Settings } from "../domain";
import { ReviewArtifact } from "./contracts";

export const BROWSER_KEY = "workdesk.awp.v2";
const LEGACY_KEY = "workdesk.awp.v1";
const ScopedReceipt = Schema.Struct({ scope: Schema.String, receipt: ActionReceipt });
const Persisted = Schema.Struct({
  schemaVersion: Schema.Literal(2),
  settings: Settings,
  reviews: Schema.Array(ReviewArtifact),
  receipts: Schema.Array(ScopedReceipt),
});
export type BrowserData = typeof Persisted.Type;
export interface SettingsRepository {
  load(): BrowserData | null;
  save(data: BrowserData): void;
}
type BrowserStorage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
const decode = Schema.decodeUnknownSync(Persisted);
const decodeLegacy = Schema.decodeUnknownSync(
  Schema.Struct({
    version: Schema.Literal(1),
    settings: Settings,
    receipts: Schema.Array(ActionReceipt),
    reports: Schema.Array(ReviewReport),
  }),
);
export function compactReview(
  report: ReviewReport,
  scope: string,
  repository: string,
  source: "mock" | "mcp",
): ReviewArtifact {
  return {
    schemaVersion: 1,
    scope,
    source,
    sensitivity: "internal",
    id: JSON.stringify([repository, report.prId, report.headSha]),
    repository,
    prId: report.prId,
    headSha: report.headSha,
    createdAt: report.generatedAt,
    verdict:
      report.complete === false
        ? "incomplete"
        : report.blockers.length
          ? "blocked"
          : report.findings.length || report.notes?.length
            ? "findings"
            : "clear",
    findingsCount: report.findings.length + (report.notes?.length ?? 0),
    blockersCount: report.blockers.length,
    summary: report.what,
  };
}
export class BrowserSettingsRepository implements SettingsRepository {
  private blocked = false;
  private legacy = false;
  constructor(private readonly storage: BrowserStorage) {}
  load(): BrowserData | null {
    try {
      const current = this.storage.getItem(BROWSER_KEY);
      if (current !== null) return decode(JSON.parse(current) as unknown);
      const raw = this.storage.getItem(LEGACY_KEY);
      if (raw === null) return null;
      const old = decodeLegacy(JSON.parse(raw) as unknown);
      const legacyScope = (source: string) => JSON.stringify(["legacy", source]);
      this.legacy = true;
      return decode({
        schemaVersion: 2,
        settings: old.settings,
        // v1 mixed scopes: retain metadata in an archive, never replay actions against a guessed target.
        reviews: old.reports.map((r) => {
          const source = r.source === "mock" ? "mock" : "mcp";
          return compactReview(r, legacyScope(source), "legacy:unknown", source);
        }),
        receipts: old.receipts.map((receipt) => ({
          scope: legacyScope(receipt.source),
          receipt: { ...receipt, body: "" },
        })),
      });
    } catch (cause) {
      this.blocked = true;
      throw cause;
    }
  }
  save(raw: BrowserData) {
    if (this.blocked) throw new Error("Browser data is invalid; original data has been preserved");
    const data = decode(raw);
    const value = JSON.stringify({
      ...data,
      reviews: data.reviews.map(({ report: _report, ...summary }) => summary),
      receipts: data.receipts.map((r) => ({ ...r, receipt: { ...r.receipt, body: "" } })),
    });
    this.storage.setItem(BROWSER_KEY, value);
    if (this.legacy) {
      if (this.storage.getItem(BROWSER_KEY) !== value)
        throw new Error("Browser migration verification failed");
      this.storage.removeItem(LEGACY_KEY);
      this.legacy = false;
    }
  }
}
