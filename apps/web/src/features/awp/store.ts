/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import * as Schema from "effect/Schema";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import {
  ActionReceipt,
  ReviewReport,
  Settings,
  Snapshot,
  type CommentInput,
  type PullRequest,
  type ReviewDecision,
} from "./domain";
import { defaultSettings } from "./fixtures";
import { repositoryKey } from "./mapping";
import type { DataProvider } from "./providers/contracts";
import { McpAgentProvider } from "./providers/mcp";
import { MockProvider } from "./providers/mock";

const STORAGE_KEY = "workdesk.awp.v1";
const CacheEntry = Schema.Struct({ key: Schema.String, snapshot: Snapshot });
const Persisted = Schema.Struct({
  version: Schema.Literal(1),
  settings: Settings,
  cache: Schema.Array(CacheEntry),
  receipts: Schema.Array(ActionReceipt),
  reports: Schema.Array(ReviewReport),
});
const decodePersisted = Schema.decodeUnknownSync(Persisted);
const decodeSnapshot = Schema.decodeSync(Snapshot);
const decodeSettings = Schema.decodeSync(Settings);
type Persisted = typeof Persisted.Type;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
type ProviderFactory = (settings: Settings, receipts: readonly ActionReceipt[]) => DataProvider;
const contextKey = (settings: Settings) =>
  JSON.stringify([
    settings.provider,
    settings.repositories.map(repositoryKey).toSorted(),
    settings.jiraUrl.replace(/\/$/, ""),
    settings.jiraProjects.toSorted(),
    settings.jiraBoards.toSorted(),
    settings.gitLogin.toLowerCase(),
    settings.jiraLogin,
    settings.team.map((p) => [p.id, p.name, p.gitLogin, p.jiraLogin, p.role]),
  ]);
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Не удалось получить данные. Повторите попытку.";

interface AwpState {
  settings: Settings;
  snapshot: Snapshot | null;
  cache: readonly (typeof CacheEntry.Type)[];
  receipts: readonly ActionReceipt[];
  reports: readonly ReviewReport[];
  loading: boolean;
  operation: string | null;
  error: string | null;
  notice: string | null;
  storageWarning: string | null;
  refresh(): Promise<void>;
  saveSettings(settings: Settings): void;
  runReview(pr: PullRequest): Promise<boolean>;
  decide(pr: PullRequest, decision: ReviewDecision, body: string): Promise<boolean>;
  comment(input: CommentInput): Promise<boolean>;
}
export function createAwpStore(
  storage?: Storage,
  factory: ProviderFactory = (s, receipts) =>
    s.provider === "mock" ? new MockProvider(s, receipts) : new McpAgentProvider(s),
) {
  let initial: Persisted = {
    version: 1,
    settings: defaultSettings,
    cache: [],
    receipts: [],
    reports: [],
  };
  let storageWarning: string | null = null;
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) initial = decodePersisted(JSON.parse(raw) as unknown);
  } catch {
    storageWarning =
      "Локальные данные недоступны или повреждены. Загружены настройки по умолчанию.";
  }
  let generation = 0;
  let pending: AbortController | null = null;
  const store = createStore<AwpState>()((set, get) => {
    async function action<T>(
      label: string,
      invoke: (provider: DataProvider, signal: AbortSignal) => Promise<T>,
      apply: (result: T) => Partial<AwpState>,
    ): Promise<boolean> {
      if (get().operation || get().loading) return false;
      const token = generation;
      pending = new AbortController();
      const signal = pending.signal;
      const { settings, receipts } = get();
      set({ operation: label, error: null, notice: null });
      try {
        const result = await invoke(factory(settings, receipts), signal);
        if (token !== generation || signal.aborted) return false;
        set({
          ...apply(result),
          notice:
            settings.provider === "mock"
              ? `${label}: сохранено локально в Mock. Внешние системы не изменялись.`
              : `${label}: подтверждено провайдером.`,
        });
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
      const updatePR = (pr: PullRequest): PullRequest =>
        pr.id !== receipt.prId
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
      return {
        receipts: [...state.receipts, receipt].slice(-100),
        snapshot,
        cache: snapshot
          ? [
              { key: contextKey(state.settings), snapshot },
              ...state.cache.filter((c) => c.key !== contextKey(state.settings)),
            ].slice(0, 4)
          : state.cache,
      };
    }
    return {
      settings: initial.settings,
      cache: initial.cache,
      snapshot: initial.cache.find((c) => c.key === contextKey(initial.settings))?.snapshot ?? null,
      receipts: initial.receipts,
      reports: initial.reports,
      loading: false,
      operation: null,
      error: null,
      notice: null,
      storageWarning,
      async refresh() {
        if (get().loading || get().operation) return;
        const token = ++generation;
        pending?.abort();
        pending = new AbortController();
        const signal = pending.signal;
        const { settings, receipts } = get();
        set({ loading: true, error: null, notice: null });
        try {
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
            updatedAt: new Date().toISOString(),
          });
          if (token !== generation || signal.aborted) return;
          const cache = [
            { key: contextKey(settings), snapshot },
            ...get().cache.filter((c) => c.key !== contextKey(settings)),
          ].slice(0, 4);
          set({ snapshot, cache });
        } catch (cause) {
          if (token === generation && !signal.aborted) {
            pending?.abort();
            set({ error: message(cause) });
          }
        } finally {
          if (token === generation) {
            pending = null;
            set({ loading: false });
          }
        }
      },
      saveSettings(raw) {
        const settings = decodeSettings(raw);
        generation++;
        pending?.abort();
        pending = null;
        set({
          settings,
          snapshot: get().cache.find((c) => c.key === contextKey(settings))?.snapshot ?? null,
          loading: false,
          operation: null,
          error: null,
          notice: "Настройки сохранены. Нажмите Refresh для обновления данных.",
        });
      },
      runReview(pr) {
        return action(
          "Code Review",
          (p, signal) => p.runCodeReview({ prId: pr.id, headSha: pr.headSha }, { signal }),
          (report) => ({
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
          }),
        );
      },
      decide(pr, decision, body) {
        return action(
          decision === "approve" ? "Approve" : "Request changes",
          (p, signal) =>
            p.approvePR({ prId: pr.id, headSha: pr.headSha, decision, body }, { signal }),
          applyReceipt,
        );
      },
      comment(input) {
        return action(
          input.inline ? "Inline-комментарий" : "Комментарий",
          (p, signal) => p.commentOnPR(input, { signal }),
          applyReceipt,
        );
      },
    };
  });
  if (storage)
    store.subscribe((state, previous) => {
      if (
        state.settings === previous.settings &&
        state.cache === previous.cache &&
        state.receipts === previous.receipts &&
        state.reports === previous.reports
      )
        return;
      try {
        storage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: 1,
            settings: state.settings,
            cache: state.cache,
            receipts: state.receipts,
            reports: state.reports,
          }),
        );
      } catch {
        store.setState({
          storageWarning:
            "Не удалось сохранить данные в localStorage. Изменения доступны до закрытия вкладки.",
        });
      }
    });
  return store;
}
function browserStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}
export const awpStore = createAwpStore(browserStorage());
export const useAwpStore = <T>(selector: (state: AwpState) => T): T => useStore(awpStore, selector);
