/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import type { DailySnapshot } from "../storage/contracts";
import { EmptyState, Panel } from "../ui";

const delta = (value: number, previous: number | undefined) =>
  previous === undefined ? "–" : `${value - previous > 0 ? "+" : ""}${value - previous}`;
export function ReleaseHistory({
  snapshots,
  release,
}: {
  snapshots: readonly DailySnapshot[];
  release?: { id: string; project: string } | undefined;
}) {
  const rows = snapshots.flatMap((snapshot) =>
    snapshot.releases
      .filter(
        (row) => !release || (row.releaseId === release.id && row.project === release.project),
      )
      .map((row) => ({ ...row, date: snapshot.date })),
  );
  const previous = new Map<string, number>();
  const dated = rows
    .map((row) => {
      const key = JSON.stringify([row.project, row.releaseId]);
      const change = delta(row.counts.done, previous.get(key));
      previous.set(key, row.counts.done);
      return { ...row, change };
    })
    .toReversed();
  return (
    <Panel
      title="Динамика релиза"
      detail={`Дней наблюдений: ${new Set(rows.map((row) => row.date)).size}`}
    >
      <p className="px-5 py-3 text-xs text-muted-foreground">
        Последний изменившийся снимок за день UTC. Δ: к предыдущему наблюдению; дни без Refresh не
        заполняются.
      </p>
      {dated.length ? (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                {[
                  "Дата UTC",
                  ...(!release ? ["Релиз"] : []),
                  "Всего",
                  "К выполнению",
                  "В работе",
                  "Ревью",
                  "Готово",
                  "Δ готово",
                  "Заблокировано",
                  "Блокеры",
                  "Без исполнителя",
                ].map((label) => (
                  <th key={label} className="px-4 py-3 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {dated.slice(0, 100).map((row) => (
                <tr key={JSON.stringify([row.date, row.project, row.releaseId])}>
                  <td className="px-4 py-3">{row.date}</td>
                  {!release && (
                    <td className="px-4 py-3">
                      {row.project} · {row.name}
                    </td>
                  )}
                  {Object.entries({
                    total: row.total,
                    todo: row.counts.todo,
                    inProgress: row.counts.in_progress,
                    review: row.counts.review,
                    done: row.counts.done,
                    change: row.change,
                    blocked: row.counts.blocked,
                    blockers: row.blockers,
                    unassigned: row.unassigned,
                  }).map(([key, value]) => (
                    <td key={key} className="px-4 py-3 tabular-nums">
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState>
          Снимков релиза пока нет. Успешный Refresh сохранит первый день наблюдений.
        </EmptyState>
      )}
      {dated.length > 100 && (
        <p className="p-5 text-xs text-muted-foreground">Показаны последние 100 снимков релизов.</p>
      )}
    </Panel>
  );
}
export function BacklogHistory({ snapshots }: { snapshots: readonly DailySnapshot[] }) {
  const rows = snapshots
    .map((snapshot, index) => ({
      ...snapshot,
      change: delta(snapshot.backlog.total, snapshots[index - 1]?.backlog.total),
    }))
    .toReversed();
  return (
    <Panel title="Бэклог по дням" detail={`Дней наблюдений: ${snapshots.length}`}>
      <p className="px-5 py-3 text-xs text-muted-foreground">
        Задачи «К выполнению» среди наблюдаемых в «Моих задачах», Team и Releases, без дублей. Это
        выборка текущей области, а не весь бэклог Jira. Δ: к предыдущему наблюдению. Даты в UTC; дни
        без Refresh остаются пропусками.
      </p>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                {[
                  "Дата UTC",
                  "К выполнению",
                  "Δ",
                  "Critical",
                  "High",
                  "Medium",
                  "Low",
                  "Без исполнителя",
                  "Наблюдаемых задач",
                ].map((label) => (
                  <th key={label} className="px-4 py-3 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.slice(0, 100).map(({ date, backlog: b, change }) => (
                <tr key={date}>
                  <td className="px-4 py-3">{date}</td>
                  {Object.entries({
                    total: b.total,
                    change,
                    critical: b.byPriority.critical,
                    high: b.byPriority.high,
                    medium: b.byPriority.medium,
                    low: b.byPriority.low,
                    unassigned: b.unassigned,
                    observed: b.observedIssueCount,
                  }).map(([key, value]) => (
                    <td key={key} className="px-4 py-3 tabular-nums">
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState>Снимков бэклога пока нет. Нажмите Refresh для начала наблюдений.</EmptyState>
      )}
      {rows.length > 100 && (
        <p className="p-5 text-xs text-muted-foreground">Показаны последние 100 дней.</p>
      )}
    </Panel>
  );
}
