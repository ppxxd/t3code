/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import * as Schema from "effect/Schema";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import {
  type ActionReceipt,
  type PublicationPreview,
  type PublicationInput,
  type ReviewReport,
  Settings,
  Snapshot,
  type CommentInput,
  type PullRequest,
  type ReviewDecision,
} from "./domain";
import { defaultSettings } from "./fixtures";
import {
  BrowserSettingsRepository,
  compactReview,
  type BrowserData,
  type SettingsRepository,
} from "./storage/browser";
import { HttpAgentTransport } from "./rpc/agent";
import { HttpCodeReviewTool } from "./rpc/review";
import type { PublicationRecord } from "@t3tools/contracts/awp";
import { HttpPublicationTool, type PublicationTool } from "./rpc/publications";
import { HttpAwpStorage } from "./rpc/storage";
import type {
  AwpEvent,
  AwpStorage,
  ReviewArtifact,
  DailySnapshot,
  BackfillReceipt,
  HistoryRange,
} from "./storage/contracts";
import { MemoryAwpStorage } from "./storage/memory";
import { readHistory, historyImport, missingHistory } from "@t3tools/shared/awpHistory";
import { dailySnapshot } from "./storage/dailySnapshot";
import { contextKey, observation } from "./storage/observation";
import type { DataProvider } from "./providers/contracts";
import { McpAgentProvider } from "./providers/mcp";
import { MockProvider } from "./providers/mock";

const decodeSnapshot = Schema.decodeSync(Snapshot);
const decodeSettings = Schema.decodeSync(Settings);
type ProviderFactory = (settings: Settings, receipts: readonly ActionReceipt[]) => DataProvider;
type CacheEntry = { readonly key: string; readonly snapshot: Snapshot; readonly expiresAt: number };
interface AwpStoreOptions {
  readonly publicationTool?: PublicationTool;
  readonly settingsRepository?: SettingsRepository | undefined;
  readonly storage?: AwpStorage;
  readonly providerFactory?: ProviderFactory;
  readonly now?: () => number;
  readonly cacheTtlMs?: number;
  readonly autoBackfill?: boolean;
}
const publicationReceipts = (publications: readonly PublicationRecord[]): ActionReceipt[] =>
  publications.flatMap((r) =>
    r.state === "confirmed" && r.nativeId && r.url && r.occurredAt
      ? [
          {
            id: r.url,
            prId: r.prId,
            headSha: r.headSha,
            kind: r.kind,
            body: "",
            inline: null,
            createdAt: r.occurredAt,
            source: "mcp",
            url: r.url,
          },
        ]
      : [],
  );
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Не удалось получить данные. Повторите попытку.";

interface AwpState {
  settings: Settings;
  snapshot: Snapshot | null;
  cache: readonly CacheEntry[];
  stale: boolean;
  expiresAt: number | null;
  storageReady: boolean;
  durable: boolean;
  events: readonly AwpEvent[];
  dailySnapshots: readonly DailySnapshot[];
  backfillHistory: readonly BackfillReceipt[];
  backfillLoading: boolean;
  historyLoading: boolean;
  historyError: string | null;
  reviewHistory: readonly ReviewArtifact[];
  receipts: readonly ActionReceipt[];
  reports: readonly ReviewReport[];
  publication: PublicationPreview | null;
  cancelPublication(): void;
  confirmPublication(): Promise<boolean>;
  loading: boolean;
  operation: string | null;
  error: string | null;
  notice: string | null;
  storageWarning: string | null;
  initialize(): Promise<void>;
  loadHistory(): Promise<void>;
  checkCache(): void;
  refresh(): Promise<void>;
  backfill(range: HistoryRange): Promise<boolean>;
  cancelBackfill(): void;
  saveSettings(settings: Settings): void;
  runReview(pr: PullRequest): Promise<boolean>;
  cancelReview(): void;
  decide(pr: PullRequest, decision: ReviewDecision, body: string): Promise<boolean>;
  comment(input: CommentInput): Promise<boolean>;
}
export function createAwpStore(options: AwpStoreOptions = {}) {
  const {
    settingsRepository,
    publicationTool = new HttpPublicationTool(),
    storage = new MemoryAwpStorage(),
    now = Date.now,
    cacheTtlMs = 5 * 60_000,
    autoBackfill = true,
    providerFactory: factory = (s, receipts) =>
      s.provider === "mock"
        ? new MockProvider(s, receipts)
        : new McpAgentProvider(s, new HttpAgentTransport(), new HttpCodeReviewTool(s)),
  } = options;
  if (!Number.isFinite(cacheTtlMs) || cacheTtlMs <= 0) throw new Error("Invalid cache TTL");
  let initial: BrowserData = {
    schemaVersion: 2,
    settings: defaultSettings,
    receipts: [],
    reviews: [],
  };
  let storageWarning: string | null = null;
  try {
    initial = settingsRepository?.load() ?? initial;
  } catch {
    storageWarning =
      "Локальные данные недоступны или повреждены. Исходные данные сохранены; загружены настройки по умолчанию.";
  }
  let scopedReceipts = initial.receipts;
  let initialization: Promise<void> | null = null;
  let generation = 0;
  let pending: AbortController | null = null;
  const store = createStore<AwpState>()((set, get) => {
    function persist() {
      try {
        settingsRepository?.save({
          schemaVersion: 2,
          settings: get().settings,
          receipts: scopedReceipts,
          reviews: get().reviewHistory,
        });
      } catch {
        set({
          storageWarning:
            "Не удалось сохранить локальные данные. Исходные данные не удалены; изменения доступны до закрытия вкладки.",
        });
      }
    }
    async function action<T>(
      label: string,
      invoke: (provider: DataProvider, signal: AbortSignal) => Promise<T>,
      apply: (result: T, signal: AbortSignal) => Promise<Partial<AwpState>> | Partial<AwpState>,
    ): Promise<boolean> {
      if (get().operation || get().loading) return false;
      const token = generation;
      pending = new AbortController();
      const signal = pending.signal;
      const { settings, receipts } = get();
      set({ operation: label, error: null, notice: null });
      try {
        await get().initialize();
        if (token !== generation || signal.aborted) return false;
        const result = await invoke(factory(settings, receipts), signal);
        if (token !== generation || signal.aborted) return false;
        const applied = await apply(result, signal);
        if (token !== generation || signal.aborted) return false;
        set({
          ...applied,
          notice:
            label === "Подготовка публикации"
              ? "Действие подготовлено. Проверьте текст и подтвердите отправку."
              : settings.provider === "mock"
                ? `${label}: сохранено локально в Mock. Внешние системы не изменялись.`
                : `${label}: подтверждено провайдером.`,
        });
        persist();
        return true;
      } catch (cause) {
        if (token === generation && !signal.aborted) set({ error: message(cause) });
        return false;
      } finally {
        if (token === generation) {
          pending = null;
          set({ operation: null });
        }
      }
    }
    function applyReceipt(receipt: ActionReceipt): Partial<AwpState> {
      const state = get();
      if (state.receipts.some((r) => r.id === receipt.id && r.source === receipt.source)) return {};
      const updatePR = (pr: PullRequest): PullRequest =>
        pr.id !== receipt.prId || pr.headSha !== receipt.headSha
          ? pr
          : {
              ...pr,
              commentCount: pr.commentCount + (receipt.kind === "comment" ? 1 : 0),
              reviewState:
                receipt.kind === "approve"
                  ? "approved"
                  : receipt.kind === "request_changes"
                    ? "changes_requested"
                    : pr.reviewState,
              lastReviewedAt: receipt.kind === "comment" ? pr.lastReviewedAt : receipt.createdAt,
            };
      const snapshot = state.snapshot
        ? {
            ...state.snapshot,
            pullRequests: state.snapshot.pullRequests.map(updatePR),
            team: state.snapshot.team.map((row) => ({
              ...row,
              pullRequests: row.pullRequests.map(updatePR),
            })),
          }
        : null;
      const receipts = [...state.receipts, receipt].slice(-100);
      const scope = contextKey(state.settings);
      scopedReceipts = [
        ...scopedReceipts.filter((r) => r.scope !== scope),
        ...receipts.map((r) => ({ scope, receipt: r })),
      ];
      return {
        receipts,
        snapshot,
        cache: snapshot
          ? [
              { key: contextKey(state.settings), snapshot, expiresAt: state.expiresAt ?? now() },
              ...state.cache.filter((c) => c.key !== contextKey(state.settings)),
            ].slice(0, 4)
          : state.cache,
      };
    }
    function preparePublication(pr: PullRequest, kind: PublicationInput["kind"], body: string) {
      return action(
        "Подготовка публикации",
        (_provider, signal) =>
          publicationTool.prepare(
            get().settings,
            {
              prId: pr.id,
              repositoryUrl: pr.repositoryUrl,
              number: pr.number,
              headSha: pr.headSha,
              kind,
              body,
            },
            signal,
          ),
        (publication) => ({ publication }),
      );
    }
    return {
      settings: initial.settings,
      cache: [],
      snapshot: null,
      expiresAt: null,
      stale: false,
      storageReady: false,
      durable: false,
      events: [],
      dailySnapshots: [],
      backfillHistory: [],
      backfillLoading: false,
      historyLoading: false,
      historyError: null,
      receipts: initial.receipts
        .filter((r) => r.scope === contextKey(initial.settings))
        .map((r) => r.receipt),
      reports: [],
      publication: null,
      reviewHistory: initial.reviews,
      loading: false,
      operation: null,
      error: null,
      notice: null,
      storageWarning,
      initialize() {
        if (initialization) return initialization;
        initialization = (async () => {
          const info = await storage.initialize();
          if (info.schemaVersion !== 1) throw new Error("Unsupported AWP storage schema version");
          for (const scope of new Set(initial.reviews.map((r) => r.scope))) {
            const saved = await storage.listReviews(scope);
            for (const artifact of initial.reviews.filter((r) => r.scope === scope)) {
              const prior = saved.find((r) => r.id === artifact.id);
              if (!prior || Date.parse(prior.createdAt) < Date.parse(artifact.createdAt))
                await storage.saveReview(artifact);
            }
          }
          const scope = contextKey(get().settings);
          const publications = await storage.listPublications(scope);
          const nativeReceipts = publicationReceipts(publications);
          const [reviews, events, dailySnapshots, backfillHistory] = await Promise.all([
            storage.listReviews(scope),
            storage.listEvents(scope),
            storage.listDailySnapshots(scope),
            storage.listBackfills(scope),
          ]);
          const merged = new Map(
            get().reviewHistory.map((r) => [JSON.stringify([r.scope, r.id]), r]),
          );
          for (const review of reviews)
            merged.set(JSON.stringify([review.scope, review.id]), review);
          set({
            storageReady: true,
            receipts:
              scope === contextKey(get().settings)
                ? [
                    ...new Map(
                      [...get().receipts, ...nativeReceipts].map((r) => [`${r.source}:${r.id}`, r]),
                    ).values(),
                  ]
                : get().receipts,
            backfillHistory:
              scope === contextKey(get().settings) ? backfillHistory : get().backfillHistory,
            dailySnapshots:
              scope === contextKey(get().settings) ? dailySnapshots : get().dailySnapshots,
            events: scope === contextKey(get().settings) ? events : get().events,
            durable: info.durable,
            storageWarning,
            reviewHistory: [...merged.values()],
            reports: [...merged.values()]
              .filter((r) => r.scope === contextKey(get().settings))
              .flatMap((r) => (r.report ? [r.report] : []))
              .slice(-30),
          });
          persist();
        })().catch((cause: unknown) => {
          initialization = null;
          set({
            storageReady: false,
            storageWarning: `Хранилище не инициализировано: ${message(cause)}`,
          });
          throw cause;
        });
        return initialization;
      },
      async loadHistory() {
        if (get().loading || get().operation) return;
        const token = generation;
        const scope = contextKey(get().settings);
        set({ historyLoading: true, historyError: null });
        try {
          await get().initialize();
          const [events, reviews, dailySnapshots, backfillHistory, publications] =
            await Promise.all([
              storage.listEvents(scope),
              storage.listReviews(scope),
              storage.listDailySnapshots(scope),
              storage.listBackfills(scope),
              storage.listPublications(scope),
            ]);
          if (token !== generation) return;
          set({
            receipts: [
              ...new Map(
                [...get().receipts, ...publicationReceipts(publications)].map((r) => [
                  `${r.source}:${r.id}`,
                  r,
                ]),
              ).values(),
            ],
            events,
            dailySnapshots,
            backfillHistory,
            reports: reviews.flatMap((r) => (r.report ? [r.report] : [])).slice(-30),
            reviewHistory: [...get().reviewHistory.filter((r) => r.scope !== scope), ...reviews],
          });
        } catch (cause) {
          if (token === generation) set({ historyError: message(cause) });
        } finally {
          if (token === generation) set({ historyLoading: false });
        }
      },
      checkCache() {
        set({ stale: get().expiresAt !== null && now() >= get().expiresAt! });
      },
      async refresh() {
        if (get().loading || get().operation) return;
        set({ publication: null });
        const token = ++generation;
        pending?.abort();
        pending = new AbortController();
        const signal = pending.signal;
        const { settings, receipts } = get();
        set({
          loading: true,
          historyLoading: false,
          error: null,
          notice: null,
          historyError: null,
        });
        try {
          await get().initialize();
          if (token !== generation || signal.aborted) return;
          const provider = factory(settings, receipts);
          const options = { signal };
          const [pullRequests, myIssues, team, releases] = await Promise.all([
            provider.getPullRequests(options),
            provider.getMyJiraIssues(options),
            provider.getTeamActivity(options),
            provider.getReleaseSummary(options),
          ]);
          const snapshot = decodeSnapshot({
            pullRequests,
            myIssues,
            team,
            releases,
            updatedAt: new Date(now()).toISOString(),
          });
          if (token !== generation || signal.aborted) return;
          await storage.capture(
            observation(settings, snapshot),
            dailySnapshot(settings, snapshot),
            signal,
          );
          const [events, dailySnapshots] = await Promise.all([
            storage.listEvents(contextKey(settings)),
            storage.listDailySnapshots(contextKey(settings)),
          ]);
          if (token !== generation || signal.aborted) return;
          const expiresAt = now() + cacheTtlMs;
          const cache = [
            { key: contextKey(settings), snapshot, expiresAt },
            ...get().cache.filter((c) => c.key !== contextKey(settings)),
          ].slice(0, 4);
          set({ snapshot, cache, expiresAt, stale: false, events, dailySnapshots });
          if (autoBackfill) {
            set({ backfillLoading: true });
            try {
              const to = Math.floor(now() / 86_400_000) * 86_400_000;
              const range = {
                from: new Date(to - 30 * 86_400_000).toISOString(),
                to: new Date(to).toISOString(),
              };
              const scope = contextKey(settings);
              const saved = await storage.listBackfills(scope);
              for (const gap of missingHistory(range, saved)) {
                const facts = await readHistory(
                  settings,
                  gap,
                  (input) => provider.getHistory(input, { signal }),
                  signal,
                );
                const batch = historyImport(settings, gap, facts, new Date(now()).toISOString());
                await storage.importHistory(batch, signal);
              }
              const [restoredEvents, backfillHistory] = await Promise.all([
                storage.listEvents(scope),
                storage.listBackfills(scope),
              ]);
              if (token === generation && !signal.aborted)
                set({ events: restoredEvents, backfillHistory });
            } catch (cause) {
              if (token === generation && !signal.aborted) set({ historyError: message(cause) });
            } finally {
              if (token === generation) set({ backfillLoading: false });
            }
          }
        } catch (cause) {
          if (token === generation && !signal.aborted) {
            pending?.abort();
            set({ error: message(cause), stale: get().snapshot !== null });
          }
        } finally {
          if (token === generation) {
            pending = null;
            set({ loading: false });
          }
        }
      },
      backfill(range) {
        const settings = get().settings;
        return action(
          "Восстановление истории",
          (provider, signal) => {
            if (Date.parse(range.to) > now())
              throw new Error("Конечная дата истории находится в будущем.");
            return readHistory(
              settings,
              range,
              (input) => provider.getHistory(input, { signal }),
              signal,
            );
          },
          async (facts, signal) => {
            await storage.importHistory(
              historyImport(settings, range, facts, new Date(now()).toISOString()),
              signal,
            );
            const scope = contextKey(settings);
            const [events, backfillHistory] = await Promise.all([
              storage.listEvents(scope),
              storage.listBackfills(scope),
            ]);
            return { events, backfillHistory, historyError: null };
          },
        );
      },
      cancelBackfill() {
        if (get().operation === "Восстановление истории" || get().backfillLoading) pending?.abort();
      },
      saveSettings(raw) {
        set({ publication: null });
        const settings = decodeSettings(raw);
        generation++;
        pending?.abort();
        pending = null;
        const key = contextKey(settings);
        const cached = get().cache.find((c) => c.key === key);
        set({
          settings,
          events: [],
          dailySnapshots: [],
          backfillHistory: [],
          backfillLoading: false,
          historyError: null,
          historyLoading: false,
          snapshot: cached?.snapshot ?? null,
          expiresAt: cached?.expiresAt ?? null,
          stale: cached ? now() >= cached.expiresAt : false,
          receipts: scopedReceipts.filter((r) => r.scope === key).map((r) => r.receipt),
          reports: key === contextKey(get().settings) ? get().reports : [],
          loading: false,
          operation: null,
          error: null,
          notice: "Настройки сохранены. Нажмите Refresh для обновления данных.",
        });
        persist();
        void get().loadHistory();
      },
      runReview(pr) {
        return action(
          "Code Review",
          (p, signal) => p.runCodeReview({ prId: pr.id, headSha: pr.headSha, pr }, { signal }),
          async (report, signal) => {
            const artifact = {
              ...compactReview(
                report,
                contextKey(get().settings),
                pr.repositoryUrl,
                get().settings.provider,
              ),
              report,
            };
            try {
              await storage.saveReview(artifact, signal);
            } catch (cause) {
              if (signal.aborted) throw cause;
              set({ storageWarning: `Отчёт получен, но не сохранён в истории: ${message(cause)}` });
            }
            return {
              reports: [
                ...get().reports.filter(
                  (r) =>
                    !(
                      r.prId === report.prId &&
                      r.headSha === report.headSha &&
                      r.source === report.source
                    ),
                ),
                report,
              ].slice(-30),
              reviewHistory: [
                ...get().reviewHistory.filter(
                  (r) => !(r.scope === artifact.scope && r.id === artifact.id),
                ),
                artifact,
              ],
            };
          },
        );
      },
      cancelReview() {
        if (get().operation === "Code Review") pending?.abort();
      },
      cancelPublication() {
        if (!get().operation) set({ publication: null });
      },
      confirmPublication() {
        const preview = get().publication;
        if (!preview) return Promise.resolve(false);
        return action(
          "Публикация",
          (_p, signal) => publicationTool.confirm(preview.token, signal),
          (receipt) => {
            if (
              receipt.source !== "mcp" ||
              receipt.prId !== preview.input.prId ||
              receipt.headSha !== preview.input.headSha ||
              receipt.kind !== preview.input.kind ||
              receipt.inline !== null ||
              !receipt.url
            )
              throw new Error("Квитанция не соответствует подтверждённому действию.");
            return { ...applyReceipt(receipt), publication: null };
          },
        );
      },
      decide(pr, decision, body) {
        if (get().settings.provider === "mcp")
          return preparePublication(pr, decision, body).then(() => false);
        return action(
          decision === "approve" ? "Approve" : "Request changes",
          (p, signal) =>
            p.approvePR({ prId: pr.id, headSha: pr.headSha, decision, body }, { signal }),
          applyReceipt,
        );
      },
      comment(input) {
        if (get().settings.provider === "mcp") {
          if (input.inline) {
            set({ error: "Публикация inline через MCP пока недоступна." });
            return Promise.resolve(false);
          }
          const pr = get().snapshot?.pullRequests.find(
            (r) => r.id === input.prId && r.headSha === input.headSha,
          );
          return pr
            ? preparePublication(pr, "comment", input.body).then(() => false)
            : Promise.resolve(false);
        }
        return action(
          input.inline ? "Inline-комментарий" : "Комментарий",
          (p, signal) => p.commentOnPR(input, { signal }),
          applyReceipt,
        );
      },
    };
  });
  return store;
}
function browserSettings(): SettingsRepository | undefined {
  try {
    return typeof window === "undefined"
      ? undefined
      : new BrowserSettingsRepository(window.localStorage);
  } catch {
    return undefined;
  }
}
export const awpStore = createAwpStore({
  settingsRepository: browserSettings(),
  storage: new HttpAwpStorage(),
});
export const useAwpStore = <T>(selector: (state: AwpState) => T): T => useStore(awpStore, selector);
