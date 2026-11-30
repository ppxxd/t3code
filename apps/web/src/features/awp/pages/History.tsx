/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { Backfill } from "./Backfill";
import { ReleaseHistory, BacklogHistory } from "./DailyHistory";
import { Button } from "~/components/ui/button";
import { useAwpStore } from "../store";
import { contextKey } from "../storage/observation";
import { EmptyState, Metric, PageTitle, Panel, ExternalLink } from "../ui";
import { statusLabels } from "../mapping";

const prStates = { open: "Открыт", draft: "Черновик", merged: "Слит", closed: "Закрыт" };
const reviewStates = {
  pending: "Ожидает ревью",
  approved: "Одобрен",
  changes_requested: "Нужны изменения",
};
function entityLabel(value: string) {
  try {
    const parts: unknown = JSON.parse(value);
    if (Array.isArray(parts)) {
      const last: unknown = parts.at(-1);
      if (typeof last === "string")
        return parts
          .slice(-2)
          .filter((part): part is string => typeof part === "string")
          .join(" · ");
    }
  } catch {
    /* Imported identifiers may already be human-readable keys. */
  }
  return value;
}
export function History() {
  const state = useAwpStore((s) => s);
  const scope = contextKey(state.settings);
  const reviews = state.reviewHistory.filter((r) => r.scope === scope).toReversed();
  const events = state.events.toSorted((a, b) =>
    (b.occurredAt ?? b.observedAt).localeCompare(a.occurredAt ?? a.observedAt),
  );
  return (
    <>
      <PageTitle
        title="История"
        subtitle={
          state.durable
            ? "События и итоги ревью сохраняются на этом компьютере."
            : "История текущей области наблюдения."
        }
        action={
          <Button
            disabled={state.historyLoading || state.loading || Boolean(state.operation)}
            onClick={() => void state.loadHistory()}
          >
            {state.historyLoading ? "Загрузка…" : "Обновить историю"}
          </Button>
        }
      />
      {state.historyError && (
        <p role="alert" className="mb-5 text-sm text-destructive-foreground">
          {state.historyError}
        </p>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Metric
          label="Записей переходов"
          value={events.length}
          detail="Переходы источников и наблюдения Refresh помечены отдельно"
        />
        <Metric
          label="Итогов ревью"
          value={reviews.length}
          detail="Краткое резюме и числа замечаний"
        />
      </div>
      <div className="mb-6 space-y-6">
        <Backfill />
        <ReleaseHistory snapshots={state.dailySnapshots} />
        <BacklogHistory snapshots={state.dailySnapshots} />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Изменения статусов" detail={String(events.length)}>
          {events.length === 0 ? (
            <EmptyState>
              Первое обновление сохраняет исходное состояние. Последующие изменения появятся здесь.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {events.slice(0, 100).map((event) => (
                <li key={event.eventId} className="space-y-2 p-5 text-sm">
                  <p className="break-words font-medium">{entityLabel(event.entityId)}</p>
                  <p>
                    {event.type === "issue_status_changed"
                      ? `${statusLabels[event.from]} → ${statusLabels[event.to]}`
                      : `${prStates[event.from.state]} / ${reviewStates[event.from.reviewState]} → ${prStates[event.to.state]} / ${reviewStates[event.to.reviewState]}`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {event.evidence
                      ? `Источник: ${new Date(event.occurredAt!).toLocaleString("ru-RU")} · получено ${new Date(event.observedAt).toLocaleString("ru-RU")}`
                      : `Наблюдение Refresh: ${new Date(event.observedAt).toLocaleString("ru-RU")}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {events.length > 100 && (
            <p className="p-5 text-xs text-muted-foreground">Показаны последние 100 изменений.</p>
          )}
        </Panel>
        <Panel title="Итоги Code Review" detail={String(reviews.length)}>
          {reviews.length === 0 ? (
            <EmptyState>Запустите Code Review в Reviews, чтобы сохранить итог проверки.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {reviews.slice(0, 100).map((review) => (
                <li key={review.id} className="space-y-2 p-5 text-sm">
                  <p className="break-words font-medium">
                    {review.repository} · {review.prId}
                  </p>
                  <p className="break-words">{review.summary}</p>
                  {review.verdict === "incomplete" && (
                    <p className="text-warning-foreground">Ревью неполное</p>
                  )}
                  {review.report?.reportId && (
                    <ExternalLink href={`/api/awp/reports/${review.report.reportId}`}>
                      Открыть полный отчёт
                    </ExternalLink>
                  )}
                  <p>
                    Замечаний: {review.findingsCount} · Блокеров: {review.blockersCount}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(review.createdAt).toLocaleString("ru-RU")} · HEAD{" "}
                    {review.headSha.slice(0, 8)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {reviews.length > 100 && (
            <p className="p-5 text-xs text-muted-foreground">Показаны последние 100 итогов.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
