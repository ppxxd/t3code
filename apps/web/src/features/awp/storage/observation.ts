import type { Settings, Snapshot } from "../domain";
import { repositoryKey } from "../mapping";
import type { Observation } from "./contracts";

export const contextKey = (settings: Settings) =>
  JSON.stringify([
    settings.provider,
    settings.repositories.map(repositoryKey).toSorted(),
    settings.jiraUrl.replace(/\/$/, ""),
    settings.jiraProjects.toSorted(),
    settings.jiraBoards.toSorted(),
    settings.gitLogin.toLowerCase(),
    settings.jiraLogin,
    settings.team
      .map((p) => [p.id, p.name, p.gitLogin, p.jiraLogin, p.role])
      .toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ]);
const prIdentity = (repository: string, id: string) =>
  JSON.stringify([repositoryKey(repository), id]);

export function observation(settings: Settings, snapshot: Snapshot): Observation {
  const issues = [
    ...snapshot.myIssues,
    ...snapshot.team.flatMap((row) => row.issues),
    ...snapshot.releases.flatMap((release) => release.issues),
  ].map((issue) => ({
    entityId: JSON.stringify([settings.jiraUrl.replace(/\/$/, ""), issue.project, issue.key]),
    status: issue.status,
  }));
  const prs = [...snapshot.pullRequests, ...snapshot.team.flatMap((row) => row.pullRequests)].map(
    (pr) => ({
      entityId: prIdentity(pr.repositoryUrl, String(pr.number)),
      state: pr.state,
      reviewState: pr.reviewState,
    }),
  );
  return {
    scope: contextKey(settings),
    source: settings.provider,
    observedAt: snapshot.updatedAt,
    issues,
    pullRequests: prs,
  };
}
