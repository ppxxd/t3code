/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import type {
  IssueStatus,
  JiraIssue,
  PullRequest,
  Release,
  ReleaseSummary,
  Settings,
  TeamActivity,
} from "./domain";

export const statusLabels: Record<IssueStatus, string> = {
  todo: "К выполнению",
  in_progress: "В работе",
  review: "На проверке",
  done: "Готово",
  blocked: "Заблокировано",
};
export const priorityLabels = {
  critical: "Критический",
  high: "Высокий",
  medium: "Средний",
  low: "Низкий",
};
export const ciLabels = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  pending: "Pending",
};
export const repositoryKey = (url: string) =>
  url
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .toLowerCase();
export const isMyPR = (pr: PullRequest, login: string) =>
  pr.author.toLowerCase() === login.toLowerCase() ||
  pr.reviewers.some((r) => r.toLowerCase() === login.toLowerCase());
export const ageDays = (date: string, now = Date.now()) =>
  Math.max(0, Math.floor((now - Date.parse(date)) / 86_400_000));
export const overdue = (issue: JiraIssue, now = Date.now()) =>
  issue.status !== "done" &&
  issue.dueDate !== null &&
  issue.dueDate < new Date(now).toISOString().slice(0, 10);
export const needsReview = (pr: PullRequest, now = Date.now()) =>
  pr.state === "open" &&
  pr.reviewState === "pending" &&
  ageDays(pr.lastReviewedAt ?? pr.createdAt, now) >= 3;
export const isActiveIssue = (issue: JiraIssue) =>
  ["in_progress", "review", "blocked"].includes(issue.status);
export function scopeData(
  settings: Settings,
  prs: readonly PullRequest[],
  issues: readonly JiraIssue[],
) {
  const repos = new Set(settings.repositories.map(repositoryKey));
  return {
    pullRequests: prs.filter((pr) => repos.has(repositoryKey(pr.repositoryUrl))),
    issues: issues.filter(
      (issue) =>
        settings.jiraProjects.includes(issue.project) &&
        (settings.jiraBoards.length === 0 ||
          (issue.board !== null && settings.jiraBoards.includes(issue.board))),
    ),
  };
}
export function mapTeam(
  settings: Settings,
  issues: readonly JiraIssue[],
  prs: readonly PullRequest[],
): TeamActivity[] {
  return settings.team.map((member) => {
    const assigned = issues.filter((i) => i.assignee === member.jiraLogin);
    const active = assigned.filter(isActiveIssue);
    const blocked = active.filter((i) => i.status === "blocked").length;
    return {
      member,
      issues: assigned,
      pullRequests: prs.filter((pr) => pr.author === member.gitLogin),
      summary: active.length
        ? `В работе: ${active
            .slice(0, 2)
            .map((i) => i.title.toLowerCase())
            .join("; ")}. ${blocked ? `Заблокировано задач: ${blocked}.` : "Блокеров нет."}`
        : "Активных задач в выбранной области нет.",
      summarySource: "mock",
    };
  });
}
export function mapRelease(
  release: Release,
  allIssues: readonly JiraIssue[],
  team: Settings["team"],
  now = Date.now(),
): ReleaseSummary {
  const issues = allIssues.filter(
    (i) => i.fixVersion === release.name && i.project === release.project,
  );
  const counts = { todo: 0, in_progress: 0, review: 0, done: 0, blocked: 0 };
  for (const issue of issues) counts[issue.status]++;
  const blockers = issues.filter(
    (i) => i.status !== "done" && (i.status === "blocked" || i.blockers.length > 0),
  );
  const unassigned = issues.filter((i) => !i.assignee && i.status !== "done");
  const late = issues.filter((i) => overdue(i, now));
  const group = (label: (issue: JiraIssue) => string) =>
    [...new Set(issues.map(label))].map((name) => {
      const rows = issues.filter((i) => label(i) === name);
      return {
        label: name,
        total: rows.length,
        done: rows.filter((i) => i.status === "done").length,
        blocked: rows.filter((i) => i.status === "blocked").length,
      };
    });
  return {
    release,
    issues,
    total: issues.length,
    counts,
    progress: issues.length ? Math.round((counts.done / issues.length) * 100) : 0,
    blockers,
    unassigned,
    risks: [
      ...(blockers.length
        ? [`Задач с блокерами: ${blockers.length}. Есть риск задержки релиза.`]
        : []),
      ...(unassigned.length ? [`Без исполнителя: ${unassigned.length}.`] : []),
      ...(late.length ? [`Просрочено задач: ${late.length}.`] : []),
    ],
    byPerson: group(
      (i) => team.find((p) => p.jiraLogin === i.assignee)?.name ?? i.assignee ?? "Без исполнителя",
    ),
    byComponent: group((i) => i.component ?? "Без компонента"),
  };
}
