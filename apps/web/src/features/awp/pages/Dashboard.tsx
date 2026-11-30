/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import {
  Clock3,
  ListTodo,
  Package,
  MessageSquare,
  Search,
  CircleCheck,
  CircleX,
  CircleDashed,
} from "lucide-react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Input } from "~/components/ui/input";
import type { PullRequest } from "../domain";
import { ageDays, ciLabels, isMyPR, needsReview, overdue } from "../mapping";
import { useAwpStore } from "../store";
import {
  AwpLink,
  EmptyState,
  ExternalLink,
  IssueTable,
  Metric,
  PageTitle,
  Panel,
  SelectControl,
} from "../ui";

export function CiStatus({ pr }: { pr: PullRequest }) {
  const Icon = pr.ci === "passed" ? CircleCheck : pr.ci === "failed" ? CircleX : CircleDashed;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs ${pr.ci === "failed" ? "text-destructive-foreground" : pr.ci === "passed" ? "text-success-foreground" : "text-muted-foreground"}`}
    >
      <Icon className="size-3.5" />
      {ciLabels[pr.ci]}
    </span>
  );
}
export function Dashboard() {
  const snapshot = useAwpStore((s) => s.snapshot);
  const settings = useAwpStore((s) => s.settings);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const [repo, setRepo] = useState("all");
  const [ci, setCi] = useState("all");
  const [sort, setSort] = useState("oldest");
  const prs = snapshot?.pullRequests.filter((p) => p.state === "open" || p.state === "draft") ?? [];
  const waiting = prs.filter((p) => needsReview(p));
  const issues = snapshot?.myIssues ?? [];
  const allIssues = snapshot?.releases.flatMap((r) => r.issues) ?? [];
  const blockers = allIssues.filter(
    (i) => i.status !== "done" && (i.status === "blocked" || i.blockers.length > 0),
  );
  const late = allIssues.filter((i) => overdue(i) && i.status !== "blocked");
  const visible = prs
    .filter(
      (pr) =>
        (scope !== "mine" || isMyPR(pr, settings.gitLogin)) &&
        (repo === "all" || pr.repository === repo) &&
        (ci === "all" || pr.ci === ci) &&
        `${pr.title} ${pr.repository} ${pr.author} #${pr.number}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .toSorted((a, b) =>
      sort === "largest"
        ? b.additions + b.deletions - (a.additions + a.deletions)
        : sort === "comments"
          ? b.commentCount - a.commentCount
          : sort === "newest"
            ? Date.parse(b.createdAt) - Date.parse(a.createdAt)
            : Date.parse(a.createdAt) - Date.parse(b.createdAt),
    );
  const nextRelease = snapshot?.releases[0];
  return (
    <>
      <PageTitle
        title="Dashboard"
        subtitle="Пульс команды, код на проверке и ближайшие поставки."
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Открытые pull requests"
          value={prs.length}
          detail={`${prs.filter((p) => isMyPR(p, settings.gitLogin)).length} на мне · автор или ревьюер`}
          icon={<PullRequestGlyph.pullRequest className="size-4" />}
          to="/reviews"
        />
        <Metric
          label="Ожидают ревью ≥ 3 дней"
          value={waiting.length}
          detail="Нужен следующий шаг по коду"
          icon={<Clock3 className="size-4" />}
          to="/reviews"
        />
        <Metric
          label="Мои активные задачи"
          value={issues.filter((i) => i.status !== "done").length}
          detail={`${issues.filter((i) => i.status === "blocked").length} заблокировано · Jira`}
          icon={<ListTodo className="size-4" />}
        />
        <Metric
          label={nextRelease?.release.name ?? "Ближайший релиз"}
          value={nextRelease ? `${nextRelease.progress}%` : "–"}
          detail={
            nextRelease
              ? `Готово ${nextRelease.counts.done} из ${nextRelease.total} задач · ${nextRelease.release.targetDate ?? "Дата не задана"}`
              : "Обновите данные"
          }
          icon={<Package className="size-4" />}
          to="/releases"
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-6">
          <Panel
            title="Pull requests"
            detail={`${visible.length} / ${prs.length}`}
            action={
              <div className="flex gap-1 rounded-md border border-border p-0.5">
                {[
                  { value: "all", label: "Все репозитории" },
                  { value: "mine", label: "На мне" },
                ].map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    aria-pressed={scope === s.value}
                    onClick={() => setScope(s.value)}
                    className={`rounded px-3 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${scope === s.value ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex flex-wrap gap-2 border-b border-border px-5 py-3">
              <div className="relative min-w-48 flex-1">
                <Input
                  aria-label="Поиск PR"
                  placeholder="Поиск PR, автора, репозитория…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <Search
                  aria-hidden
                  className="pointer-events-none absolute right-2.5 top-2 size-3.5 text-muted-foreground"
                />
              </div>
              <SelectControl
                label="Репозиторий"
                value={repo}
                onChange={setRepo}
                options={[
                  { value: "all", label: "Репозиторий: все" },
                  ...[...new Set(prs.map((p) => p.repository))].map((r) => ({
                    value: r,
                    label: r.split("/").at(-1)!,
                  })),
                ]}
              />
              <SelectControl
                label="Статус CI"
                value={ci}
                onChange={setCi}
                options={[
                  { value: "all", label: "CI: все" },
                  ...Object.entries(ciLabels).map(([value, label]) => ({ value, label })),
                ]}
              />
              <SelectControl
                label="Сортировка PR"
                value={sort}
                onChange={setSort}
                options={[
                  { value: "oldest", label: "Сначала старые" },
                  { value: "newest", label: "Сначала новые" },
                  { value: "largest", label: "Большой diff" },
                  { value: "comments", label: "Обсуждаемые" },
                ]}
              />
            </div>
            {visible.length ? (
              <div className="max-h-136 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 font-medium">Pull request</th>
                      <th className="px-3 py-3 font-medium">Автор / CI</th>
                      <th className="px-3 py-3 font-medium">Возраст</th>
                      <th className="px-5 py-3 font-medium">Diff / обсуждение</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visible.map((pr) => (
                      <tr key={pr.id} className="hover:bg-muted/30">
                        <td className="min-w-70 px-5 py-3">
                          <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                            <span>{pr.repository}</span>
                            <span>#{pr.number}</span>
                            {pr.state === "draft" && <Badge variant="secondary">Draft</Badge>}
                            {pr.reviewState === "approved" && (
                              <Badge variant="success">Approved</Badge>
                            )}
                            {pr.reviewState === "changes_requested" && (
                              <Badge variant="warning">Changes</Badge>
                            )}
                          </div>
                          <AwpLink
                            to={`/reviews?pr=${pr.id}`}
                            className="font-medium hover:text-primary"
                          >
                            {pr.title}
                          </AwpLink>
                        </td>
                        <td className="px-3 py-3">
                          <div className="mb-1.5 text-xs">{pr.author}</div>
                          <CiStatus pr={pr} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
                          {ageDays(pr.createdAt)} дн.
                        </td>
                        <td className="whitespace-nowrap px-5 py-3">
                          <div className="font-mono text-xs">
                            <span className="text-success-foreground">+{pr.additions}</span>{" "}
                            <span className="text-destructive-foreground">−{pr.deletions}</span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                            <MessageSquare className="size-3" />
                            {pr.commentCount}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>PR по выбранным фильтрам не найдены.</EmptyState>
            )}
          </Panel>
          <Panel title="Мои задачи Jira" detail={`${issues.length}`}>
            <IssueTable issues={issues} />
          </Panel>
        </div>
        <Panel
          title="Требует внимания"
          detail={`${waiting.length + blockers.length + late.length}`}
        >
          <div className="divide-y divide-border">
            <div className="p-5">
              <h3 className="mb-3 flex items-center justify-between text-sm font-medium">
                PR без свежего ревью{" "}
                <Badge variant="warning" size="lg">
                  {waiting.length}
                </Badge>
              </h3>
              <div className="space-y-4">
                {waiting.slice(0, 4).map((p) => (
                  <div key={p.id}>
                    <AwpLink to={`/reviews?pr=${p.id}`} className="text-sm hover:text-primary">
                      {p.title}
                    </AwpLink>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {p.repository.split("/").at(-1)} · {ageDays(p.lastReviewedAt ?? p.createdAt)}{" "}
                      дн. ожидания
                    </p>
                  </div>
                ))}
                {!waiting.length && (
                  <p className="text-sm text-muted-foreground">Нет зависших ревью.</p>
                )}
              </div>
            </div>
            <div className="p-5">
              <h3 className="mb-3 flex items-center justify-between text-sm font-medium">
                Задачи с блокерами{" "}
                <Badge variant="error" size="lg">
                  {blockers.length}
                </Badge>
              </h3>
              <div className="space-y-4">
                {blockers.slice(0, 3).map((i) => (
                  <div key={i.id}>
                    <div className="text-xs">
                      <ExternalLink href={i.url}>{i.key}</ExternalLink>
                    </div>
                    <p className="mt-1 text-sm">{i.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {i.blockers.join("; ") || "Требуется разблокировка"}
                    </p>
                  </div>
                ))}
              </div>
              <div className="mt-4 text-sm">
                <AwpLink to="/releases" className="text-primary hover:underline">
                  Все блокеры по релизам
                </AwpLink>
              </div>
            </div>
            <div className="p-5">
              <h3 className="mb-3 flex items-center justify-between text-sm font-medium">
                Просроченные задачи{" "}
                <Badge variant="warning" size="lg">
                  {late.length}
                </Badge>
              </h3>
              {late.slice(0, 3).map((i) => (
                <div key={i.id} className="mb-3 text-sm">
                  <ExternalLink href={i.url}>{i.key}</ExternalLink>
                  <p className="mt-1">{i.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Срок {i.dueDate}</p>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
