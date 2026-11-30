import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  HistoryRange,
  type AwpEvent,
  type BackfillReceipt,
  type HistoryImport,
} from "@t3tools/contracts/awp";
import {
  HistoryPage,
  ProviderError,
  type HistoryPageInput,
  type Settings,
  type SourceTransition,
} from "@t3tools/contracts/awpData";

const decodePage = Schema.decodeUnknownSync(HistoryPage);
const decodeRange = Schema.decodeUnknownSync(HistoryRange);
const repoKey = (value: string) =>
  value
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .toLowerCase();
function requireFact(value: boolean) {
  if (!value)
    throw new ProviderError({
      code: "INVALID_RESPONSE",
      message:
        "История источника не подтверждает выбранную область, период или полную пагинацию. Период не сохранён.",
    });
}
export const contextKey = (settings: Settings) =>
  JSON.stringify([
    settings.provider,
    settings.repositories.map(repoKey).sort(),
    settings.jiraUrl.replace(/\/$/, ""),
    [...settings.jiraProjects].sort(),
    [...settings.jiraBoards].sort(),
    settings.gitLogin.toLowerCase(),
    settings.jiraLogin,
    settings.team
      .map((p) => [p.id, p.name, p.gitLogin, p.jiraLogin, p.role])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ]);

function identity(settings: Settings, fact: SourceTransition) {
  return fact.system === "jira"
    ? JSON.stringify([settings.jiraUrl.replace(/\/$/, ""), fact.project, fact.key])
    : JSON.stringify([repoKey(fact.repositoryUrl), String(fact.number)]);
}
export function validateHistoryPage(
  settings: Settings,
  input: HistoryPageInput,
  raw: unknown,
): HistoryPage {
  decodeRange(input.range);
  const page = decodePage(raw);
  requireFact(
    page.from === input.range.from && page.to === input.range.to && page.cursor === input.cursor,
  );
  requireFact(
    page.complete === (page.nextCursor === null) &&
      (page.nextCursor === null || page.nextCursor !== page.cursor),
  );
  for (const fact of page.events) {
    requireFact(
      Date.parse(fact.occurredAt) >= Date.parse(page.from) &&
        Date.parse(fact.occurredAt) < Date.parse(page.to),
    );
    const url = new URL(fact.url);
    if (fact.system === "jira") {
      const jira = new URL(settings.jiraUrl);
      requireFact(
        settings.jiraProjects.includes(fact.project) &&
          (settings.jiraBoards.length === 0 ||
            (fact.board !== null && settings.jiraBoards.includes(fact.board))),
      );
      requireFact(
        url.origin === jira.origin &&
          url.pathname === jira.pathname.replace(/\/$/, "") + "/browse/" + fact.key,
      );
      requireFact(fact.from !== fact.to);
    } else {
      const repo = new URL(fact.repositoryUrl.replace(/\.git$/, "").replace(/\/+$/, ""));
      requireFact(
        settings.repositories.some((value) => repoKey(value) === repoKey(fact.repositoryUrl)),
      );
      requireFact(
        url.origin === repo.origin &&
          url.pathname.startsWith(repo.pathname + "/") &&
          url.pathname.split("/").at(-1) === String(fact.number),
      );
      requireFact(
        fact.from.state !== fact.to.state || fact.from.reviewState !== fact.to.reviewState,
      );
    }
  }
  return page;
}
export async function readHistory(
  settings: Settings,
  range: HistoryRange,
  read: (input: HistoryPageInput) => Promise<HistoryPage>,
  signal?: AbortSignal,
): Promise<readonly SourceTransition[]> {
  decodeRange(range);
  const seen = new Set<string | null>();
  const facts = new Map<string, SourceTransition>();
  let cursor: string | null = null;
  for (let index = 0; index < 100; index++) {
    signal?.throwIfAborted();
    requireFact(!seen.has(cursor));
    seen.add(cursor);
    const input = { range, cursor };
    const page = validateHistoryPage(settings, input, await read(input));
    signal?.throwIfAborted();
    for (const fact of page.events) {
      const key = JSON.stringify([identity(settings, fact), fact.sourceEventId]);
      const previous = facts.get(key);
      requireFact(!previous || JSON.stringify(previous) === JSON.stringify(fact));
      facts.set(key, fact);
    }
    requireFact(facts.size <= 10_000);
    if (page.complete) return [...facts.values()];
    cursor = page.nextCursor;
  }
  throw new ProviderError({
    code: "INVALID_RESPONSE",
    message:
      "История превышает 100 страниц. Выберите меньший период; частичный результат не сохранён.",
  });
}
export function historyImport(
  settings: Settings,
  range: HistoryRange,
  facts: readonly SourceTransition[],
  completedAt: string,
): HistoryImport {
  const scope = contextKey(settings);
  const events: AwpEvent[] = facts
    .map((fact): AwpEvent => {
      const entityId = identity(settings, fact);
      const base = {
        schemaVersion: 1 as const,
        scope,
        source: settings.provider,
        sensitivity: "internal" as const,
        entityId,
        revision: fact.revision,
        observedAt: completedAt,
        occurredAt: fact.occurredAt,
        eventId: bytesToHex(
          sha256(
            new TextEncoder().encode(
              JSON.stringify([scope, "source_history", entityId, fact.sourceEventId]),
            ),
          ),
        ),
        evidence: { kind: "source_history" as const, eventId: fact.sourceEventId },
      };
      return fact.system === "jira"
        ? { ...base, type: "issue_status_changed", from: fact.from, to: fact.to }
        : { ...base, type: "pr_state_changed", from: fact.from, to: fact.to };
    })
    .sort(
      (a, b) => a.occurredAt!.localeCompare(b.occurredAt!) || a.eventId.localeCompare(b.eventId),
    );
  return { ...range, scope, source: settings.provider, completedAt, events };
}
export function missingHistory(
  range: HistoryRange,
  receipts: readonly BackfillReceipt[],
): HistoryRange[] {
  let from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const missing: HistoryRange[] = [];
  for (const receipt of [...receipts].sort((a, b) => Date.parse(a.from) - Date.parse(b.from))) {
    const start = Math.max(Date.parse(receipt.from), from),
      end = Math.min(Date.parse(receipt.to), to);
    if (end <= from || start >= to) continue;
    if (start > from)
      missing.push({
        from: DateTime.formatIso(DateTime.makeUnsafe(from)),
        to: DateTime.formatIso(DateTime.makeUnsafe(start)),
      });
    from = Math.max(from, end);
  }
  if (from < to)
    missing.push({
      from: DateTime.formatIso(DateTime.makeUnsafe(from)),
      to: DateTime.formatIso(DateTime.makeUnsafe(to)),
    });
  return missing;
}
