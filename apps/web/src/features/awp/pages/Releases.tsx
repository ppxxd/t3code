/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { ReleaseHistory } from "./DailyHistory";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import type { ReleaseSummary } from "../domain";
import { statusLabels } from "../mapping";
import { useAwpStore } from "../store";
import {
  EmptyState,
  ExternalLink,
  IssueTable,
  Metric,
  PageTitle,
  Panel,
  Progress,
  SelectControl,
} from "../ui";

export function Releases() {
  const dailySnapshots = useAwpStore((s) => s.dailySnapshots);
  const releases = useAwpStore((s) => s.snapshot?.releases) ?? [];
  const [id, setId] = useState("");
  const selected = releases.find((r) => r.release.id === id) ?? releases[0];
  return (
    <>
      <PageTitle
        title="Releases"
        subtitle="Готовность fix version, зависимости и риски перед поставкой."
        action={
          releases.length > 0 && (
            <SelectControl
              label="Fix version"
              value={selected?.release.id ?? ""}
              onChange={setId}
              options={releases.map((r) => ({ value: r.release.id, label: r.release.name }))}
            />
          )
        }
      />
      {selected ? (
        <ReleaseDetail release={selected} />
      ) : (
        <Panel title="Релизы">
          <EmptyState>
            Нет fix version в выбранной области. Проверьте Jira-проекты и нажмите Refresh.
          </EmptyState>
        </Panel>
      )}
      {!selected && (
        <div className="mt-6">
          <ReleaseHistory snapshots={dailySnapshots} />
        </div>
      )}
    </>
  );
}
function ReleaseDetail({ release: r }: { release: ReleaseSummary }) {
  const dailySnapshots = useAwpStore((s) => s.dailySnapshots);
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold">{r.release.name}</h2>
              <Badge variant={r.blockers.length ? "warning" : "success"} size="lg">
                {r.blockers.length ? "Есть риски" : "Без блокеров"}
              </Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{r.release.description}</p>
          </div>
          <div className="text-right text-sm text-muted-foreground">
            Целевая дата
            <p className="mt-1 font-medium text-foreground">
              {r.release.targetDate ?? "Не задана"}
            </p>
          </div>
        </div>
        <div className="my-4 flex justify-between text-sm">
          <span>
            Готово {r.counts.done} из {r.total} задач
          </span>
          <span className="font-semibold tabular-nums">{r.progress}%</span>
        </div>
        <Progress value={r.progress} label={`Готовность ${r.release.name}`} />
      </section>
      <div className="grid gap-4 sm:grid-cols-3">
        <Metric label="Всего задач" value={r.total} detail={`${r.counts.done} завершено`} />
        <Metric label="Блокеры" value={r.blockers.length} detail="Мешают завершению релиза" />
        <Metric label="Без исполнителя" value={r.unassigned.length} detail="Требуется назначение" />
      </div>
      <ReleaseHistory snapshots={dailySnapshots} release={r.release} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Panel title="Статусы">
          <div className="space-y-4 p-5">
            {Object.entries(r.counts).map(([status, count]) => (
              <div key={status}>
                <div className="mb-2 flex justify-between text-sm">
                  <span>{statusLabels[status as keyof typeof statusLabels]}</span>
                  <span className="tabular-nums">{count}</span>
                </div>
                <Progress
                  value={r.total ? (count / r.total) * 100 : 0}
                  label={statusLabels[status as keyof typeof statusLabels]}
                />
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Риски релиза">
          <div className="space-y-3 p-5">
            {r.risks.length ? (
              r.risks.map((risk) => (
                <p
                  key={risk}
                  className="rounded-lg border border-warning/25 bg-warning/5 p-3 text-sm leading-relaxed"
                >
                  {risk}
                </p>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">В текущих данных рисков не выявлено.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Сводка рассчитана из задач выбранной fix version.
            </p>
          </div>
        </Panel>
        <Panel title="По людям">
          <Breakdown rows={r.byPerson} />
        </Panel>
        <Panel title="По компонентам">
          <Breakdown rows={r.byComponent} />
        </Panel>
      </div>
      <Panel title="Блокеры" detail={`${r.blockers.length}`}>
        <div className="divide-y divide-border">
          {r.blockers.map((i) => (
            <div key={i.id} className="px-5 py-4">
              <div className="mb-1 text-sm">
                <ExternalLink href={i.url}>{i.key}</ExternalLink>
                <span className="ml-3 font-medium">{i.title}</span>
              </div>
              <p className="text-sm text-muted-foreground">
                {i.blockers.join("; ") || "Требуется разблокировка"} ·{" "}
                {i.assignee ?? "Без исполнителя"}
              </p>
            </div>
          ))}
          {!r.blockers.length && <EmptyState>Блокеров нет.</EmptyState>}
        </div>
      </Panel>
      <Panel title="Задачи без исполнителя" detail={`${r.unassigned.length}`}>
        <IssueTable issues={r.unassigned} />
      </Panel>
      <Panel title="Все задачи релиза" detail={`${r.total}`}>
        <IssueTable issues={r.issues} />
      </Panel>
    </div>
  );
}
function Breakdown({ rows }: { rows: ReleaseSummary["byPerson"] }) {
  return rows.length ? (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Группа</th>
            <th className="px-3 py-3 font-medium">Всего</th>
            <th className="px-3 py-3 font-medium">Готово</th>
            <th className="px-5 py-3 font-medium">Blocked</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="px-5 py-3">{row.label}</td>
              <td className="px-3 py-3 tabular-nums">{row.total}</td>
              <td className="px-3 py-3 tabular-nums">{row.done}</td>
              <td className="px-5 py-3 tabular-nums text-destructive-foreground">
                {row.blocked || "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <EmptyState>В релизе нет задач.</EmptyState>
  );
}
