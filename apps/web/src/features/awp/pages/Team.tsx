/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { Badge } from "~/components/ui/badge";
import { isActiveIssue } from "../mapping";
import { useAwpStore } from "../store";
import { Avatar, AwpLink, EmptyState, IssueTable, Metric, PageTitle, Panel, Progress } from "../ui";

export function Team() {
  const team = useAwpStore((s) => s.snapshot?.team) ?? [];
  const overloaded = team.filter((p) => p.issues.filter(isActiveIssue).length > 4);
  const blocked = team.filter((p) =>
    p.issues.some((i) => i.status === "blocked" || i.blockers.length > 0),
  );
  return (
    <>
      <PageTitle
        title="Team"
        subtitle="Кто чем занят, где нужна помощь и как распределена нагрузка."
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Metric label="В команде" value={team.length} detail="Люди из Settings" />
        <Metric
          label="Повышенная нагрузка"
          value={overloaded.length}
          detail={
            overloaded.map((p) => p.member.name.split(" ")[0]).join(", ") ||
            "Больше 4 активных задач"
          }
        />
        <Metric
          label="Нужна разблокировка"
          value={blocked.length}
          detail={blocked.map((p) => p.member.name.split(" ")[0]).join(", ") || "Блокеров нет"}
        />
      </div>
      {!team.length && (
        <Panel title="Команда">
          <EmptyState>Добавьте людей в Settings и обновите данные.</EmptyState>
        </Panel>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        {team.map(({ member, issues, pullRequests, summary, summarySource }) => {
          const active = issues.filter(isActiveIssue);
          const done = issues.filter((i) => i.status === "done").length;
          const blockers = issues.filter(
            (i) => i.status === "blocked" || i.blockers.length > 0,
          ).length;
          const prs = pullRequests.filter((p) => p.state === "open" || p.state === "draft");
          return (
            <section key={member.id} className="min-w-0 rounded-xl border border-border bg-card">
              <div className="p-5">
                <div className="flex items-center gap-3">
                  <Avatar name={member.name} />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold">{member.name}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {member.role} · @{member.gitLogin}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {blockers > 0 && (
                      <Badge variant="error" size="lg">
                        Blocked
                      </Badge>
                    )}
                    {active.length > 4 && (
                      <Badge variant="warning" size="lg">
                        Нагрузка
                      </Badge>
                    )}
                    {blockers === 0 && active.length <= 4 && (
                      <Badge variant="secondary" size="lg">
                        В ритме
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <p className="text-xl font-semibold tabular-nums">{done}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Готово</p>
                  </div>
                  <div>
                    <p className="text-xl font-semibold tabular-nums">{active.length - blockers}</p>
                    <p className="mt-1 text-xs text-muted-foreground">В работе / review</p>
                  </div>
                  <div>
                    <p className="text-xl font-semibold tabular-nums text-destructive-foreground">
                      {blockers}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">Blocked</p>
                  </div>
                </div>
                <div className="mt-4">
                  <Progress
                    value={issues.length ? Math.round((done / issues.length) * 100) : 0}
                    label={`Прогресс ${member.name}`}
                  />
                </div>
                <div className="mt-5 rounded-lg bg-muted/40 p-3">
                  <div className="mb-2 text-xs font-medium text-muted-foreground">
                    Чем занят · {summarySource === "mock" ? "Mock summary" : "Agent summary"}
                  </div>
                  <p className="text-sm leading-relaxed">{summary}</p>
                </div>
              </div>
              <details className="border-t border-border" open>
                <summary className="cursor-pointer px-5 py-3 text-sm font-medium">
                  Задачи в работе · {active.length}
                </summary>
                <IssueTable issues={active} compact />
              </details>
              <details className="border-t border-border">
                <summary className="cursor-pointer px-5 py-3 text-sm font-medium">
                  Pull requests · {prs.length}
                </summary>
                <div className="space-y-3 px-5 pb-5">
                  {prs.map((pr) => (
                    <div key={pr.id}>
                      <AwpLink to={`/reviews?pr=${pr.id}`} className="text-sm hover:text-primary">
                        #{pr.number} {pr.title}
                      </AwpLink>
                      <p className="mt-1 text-xs text-muted-foreground">{pr.repository}</p>
                    </div>
                  ))}
                  {!prs.length && <p className="text-sm text-muted-foreground">Открытых PR нет.</p>}
                </div>
              </details>
            </section>
          );
        })}
      </div>
      <p className="mt-5 text-xs text-muted-foreground">
        Учебная эвристика нагрузки: больше 4 задач в работе, review или blocked. Это сигнал для
        обсуждения, а не оценка продуктивности.
      </p>
    </>
  );
}
