import type { Settings, Snapshot, JiraIssue } from "../domain";
import type { DailySnapshot } from "./contracts";
import { contextKey } from "./observation";

export function dailySnapshot(settings: Settings, snapshot: Snapshot): DailySnapshot {
  const issues = new Map<string, JiraIssue>();
  for (const issue of [
    ...snapshot.myIssues,
    ...snapshot.team.flatMap((row) => row.issues),
    ...snapshot.releases.flatMap((release) => release.issues),
  ]) {
    const key = JSON.stringify([issue.project, issue.key]);
    const previous = issues.get(key);
    if (
      previous &&
      (previous.status !== issue.status ||
        previous.priority !== issue.priority ||
        previous.assignee !== issue.assignee)
    )
      throw new Error("Conflicting AWP daily issue");
    issues.set(key, issue);
  }
  const backlog = [...issues.values()].filter((issue) => issue.status === "todo");
  const byPriority = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const issue of backlog) byPriority[issue.priority]++;
  return {
    schemaVersion: 1,
    scope: contextKey(settings),
    source: settings.provider,
    sensitivity: "internal",
    observedAt: snapshot.updatedAt,
    date: snapshot.updatedAt.slice(0, 10),
    releases: snapshot.releases
      .map(({ release, total, counts, blockers, unassigned }) => ({
        releaseId: release.id,
        project: release.project,
        name: release.name,
        targetDate: release.targetDate,
        total,
        counts,
        blockers: blockers.length,
        unassigned: unassigned.length,
      }))
      .toSorted((a, b) =>
        JSON.stringify([a.project, a.releaseId]).localeCompare(
          JSON.stringify([b.project, b.releaseId]),
        ),
      ),
    backlog: {
      coverage: "observed_todo",
      observedIssueCount: issues.size,
      total: backlog.length,
      unassigned: backlog.filter((issue) => issue.assignee === null).length,
      byPriority,
    },
  };
}
