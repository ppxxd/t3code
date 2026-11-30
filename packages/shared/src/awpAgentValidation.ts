import { validateHistoryPage } from "./awpHistory.ts";
import {
  ProviderError,
  type JiraIssue,
  type PullRequest,
  type ReleaseSummary,
  type Settings,
  type TeamActivity,
  type HistoryPageInput,
  type ReviewInput,
  type ReviewTarget,
} from "@t3tools/contracts/awpData";
import type { AgentResponses } from "./awpAgent.ts";
import type { AgentReadMethod } from "@t3tools/contracts/awpData";

const repoKey = (value: string) =>
  value
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .toLowerCase();
function requireFact(valid: boolean) {
  if (!valid)
    throw new ProviderError({
      code: "INVALID_RESPONSE",
      message:
        "Ответ MCP не соответствует выбранной области или содержит несогласованные данные. Предыдущие данные сохранены.",
    });
}
function unique(values: readonly string[]) {
  requireFact(new Set(values).size === values.length);
}
function issues(settings: Settings, rows: readonly JiraIssue[]) {
  unique(rows.map((r) => r.key));
  for (const row of rows) {
    requireFact(settings.jiraProjects.includes(row.project));
    requireFact(
      settings.jiraBoards.length === 0 ||
        (row.board !== null && settings.jiraBoards.includes(row.board)),
    );
    const url = new URL(row.url);
    const jira = new URL(settings.jiraUrl);
    requireFact(
      url.origin === jira.origin &&
        url.pathname.startsWith(jira.pathname.replace(/\/$/, "") + "/browse/") &&
        url.pathname.endsWith("/" + row.key),
    );
  }
}
function prs(settings: Settings, rows: readonly PullRequest[]) {
  unique(rows.map((r) => JSON.stringify([repoKey(r.repositoryUrl), r.id])));
  for (const row of rows) {
    requireFact(settings.repositories.some((repo) => repoKey(repo) === repoKey(row.repositoryUrl)));
    const repo = new URL(row.repositoryUrl.replace(/\.git$/, ""));
    const url = new URL(row.url);
    requireFact(
      url.origin === repo.origin && url.pathname.startsWith(repo.pathname.replace(/\/$/, "") + "/"),
    );
    requireFact(/^[a-f0-9]{40,64}$/i.test(row.headSha));
  }
}
function team(settings: Settings, rows: readonly TeamActivity[]) {
  unique(rows.map((r) => r.member.id));
  requireFact(rows.length === settings.team.length);
  for (const row of rows) {
    const member = settings.team.find((m) => m.id === row.member.id);
    requireFact(
      member !== undefined &&
        member.name === row.member.name &&
        member.gitLogin === row.member.gitLogin &&
        member.jiraLogin === row.member.jiraLogin &&
        member.role === row.member.role,
    );
    requireFact(row.summarySource === "agent");
    issues(settings, row.issues);
    prs(settings, row.pullRequests);
    requireFact(row.issues.every((i) => i.assignee === row.member.jiraLogin));
    requireFact(
      row.pullRequests.every((p) => p.author.toLowerCase() === row.member.gitLogin.toLowerCase()),
    );
  }
}
function releases(settings: Settings, rows: readonly ReleaseSummary[]) {
  unique(rows.map((r) => JSON.stringify([r.release.project, r.release.id])));
  for (const row of rows) {
    requireFact(settings.jiraProjects.includes(row.release.project));
    issues(settings, row.issues);
    requireFact(
      row.issues.every(
        (i) => i.project === row.release.project && i.fixVersion === row.release.name,
      ),
    );
    requireFact(row.total === row.issues.length);
    const counts = { todo: 0, in_progress: 0, review: 0, done: 0, blocked: 0 };
    for (const issue of row.issues) counts[issue.status]++;
    requireFact(
      Object.keys(counts).every(
        (status) =>
          counts[status as keyof typeof counts] === row.counts[status as keyof typeof counts],
      ),
    );
    requireFact(Math.abs(row.progress - (row.total ? (counts.done / row.total) * 100 : 0)) <= 0.5);
    const blocked = row.issues.filter(
      (i) => i.status !== "done" && (i.status === "blocked" || i.blockers.length > 0),
    );
    const unassigned = row.issues.filter((i) => !i.assignee && i.status !== "done");
    const sameIssues = (expected: readonly JiraIssue[], actual: readonly JiraIssue[]) => {
      unique(actual.map((i) => i.key));
      requireFact(
        expected.length === actual.length &&
          actual.every((i) =>
            expected.some((e) => e.key === i.key && JSON.stringify(e) === JSON.stringify(i)),
          ),
      );
    };
    sameIssues(blocked, row.blockers);
    sameIssues(unassigned, row.unassigned);
    const validateGroups = (
      actual: ReleaseSummary["byPerson"],
      label: (issue: JiraIssue) => string,
    ) => {
      unique(actual.map((g) => g.label));
      const labels = [...new Set(row.issues.map(label))];
      requireFact(actual.length === labels.length);
      for (const name of labels) {
        const rows = row.issues.filter((i) => label(i) === name);
        const group = actual.find((g) => g.label === name);
        requireFact(
          group !== undefined &&
            group.total === rows.length &&
            group.done === rows.filter((i) => i.status === "done").length &&
            group.blocked === rows.filter((i) => i.status === "blocked").length,
        );
      }
    };
    validateGroups(
      row.byPerson,
      (i) =>
        settings.team.find((m) => m.jiraLogin === i.assignee)?.name ??
        i.assignee ??
        "Без исполнителя",
    );
    validateGroups(row.byComponent, (i) => i.component ?? "Без компонента");
  }
}
export function validateAgentRead<K extends AgentReadMethod>(
  method: K,
  settings: Settings,
  data: AgentResponses[K],
  input?: HistoryPageInput | ReviewInput,
): AgentResponses[K] {
  switch (method) {
    case "getReviewTarget": {
      const target = data as ReviewTarget;
      const expected = input as ReviewInput | undefined;
      requireFact(expected !== undefined);
      prs(settings, [target.pr]);
      requireFact(
        target.pr.id === expected!.prId &&
          target.pr.number === expected!.number &&
          repoKey(target.pr.repositoryUrl) === repoKey(expected!.repositoryUrl),
      );
      requireFact(
        /^[a-f0-9]{40,64}$/i.test(target.baseSha) && /^[a-f0-9]{40,64}$/i.test(target.diffBaseSha),
      );
      if (target.pr.headSha !== expected!.headSha)
        throw new ProviderError({
          code: "STALE_HEAD",
          message: "HEAD PR изменился. Обновите данные перед ревью.",
        });
      break;
    }
    case "getHistory":
      requireFact(input !== undefined);
      validateHistoryPage(settings, input! as HistoryPageInput, data);
      break;
    case "getPullRequests":
      prs(settings, data as readonly PullRequest[]);
      break;
    case "getMyJiraIssues": {
      const rows = data as readonly JiraIssue[];
      issues(settings, rows);
      requireFact(rows.every((row) => row.assignee === settings.jiraLogin));
      break;
    }
    case "getTeamActivity":
      team(settings, data as readonly TeamActivity[]);
      break;
    case "getReleaseSummary":
      releases(settings, data as readonly ReleaseSummary[]);
      break;
  }
  return data;
}
