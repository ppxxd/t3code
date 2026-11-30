import { describe, expect, it } from "vite-plus/test";
import { createFixtures, defaultSettings } from "./fixtures";
import { ageDays, isMyPR, mapRelease, mapTeam, needsReview, overdue, scopeData } from "./mapping";

const now = Date.parse("2026-11-29T12:00:00Z");
describe("AWP mapping", () => {
  it("computes release totals, status counts and breakdowns from the same scoped issues", () => {
    const data = createFixtures(defaultSettings, now);
    for (const release of data.releases) {
      const r = mapRelease(release, data.issues, defaultSettings.team, now);
      expect(r.total).toBe(14);
      expect(Object.values(r.counts).reduce((a, b) => a + b, 0)).toBe(r.total);
      expect(r.byPerson.reduce((a, b) => a + b.total, 0)).toBe(r.total);
      expect(r.byComponent.reduce((a, b) => a + b.total, 0)).toBe(r.total);
      expect(r.progress).toBe(Math.round((r.counts.done / r.total) * 100));
      expect(r.blockers.every((i) => i.status !== "done")).toBe(true);
      expect(r.unassigned.every((i) => i.assignee === null)).toBe(true);
    }
    const empty = mapRelease(data.releases[0]!, [], [], now);
    expect(empty.progress).toBe(0);
    expect(empty.risks).toEqual([]);
  });
  it("maps identities separately for Git and Jira and handles a new team member", () => {
    const data = createFixtures(defaultSettings, now);
    const team = mapTeam(defaultSettings, data.issues, data.pullRequests);
    expect(team[1]!.issues.every((i) => i.assignee === "anna")).toBe(true);
    expect(team[1]!.pullRequests.every((p) => p.author === "anna-s")).toBe(true);
    const added = mapTeam(
      {
        ...defaultSettings,
        team: [
          {
            id: "new",
            name: "Новый участник",
            gitLogin: "new-git",
            jiraLogin: "new-jira",
            role: "QA",
          },
        ],
      },
      data.issues,
      data.pullRequests,
    )[0]!;
    expect(added.issues).toEqual([]);
    expect(added.pullRequests).toEqual([]);
  });
  it("normalizes repository URLs and applies project and board scope", () => {
    const data = createFixtures(defaultSettings, now);
    const scoped = scopeData(
      {
        ...defaultSettings,
        repositories: ["https://github.com/ACME/platform-api.git/"],
        jiraBoards: ["Other"],
      },
      data.pullRequests,
      data.issues,
    );
    expect(scoped.pullRequests).toHaveLength(8);
    expect(scoped.issues).toEqual([]);
    expect(isMyPR(data.pullRequests[1]!, "ANDREY")).toBe(true);
    expect(isMyPR(data.pullRequests[0]!, "andrey")).toBe(true);
    expect(isMyPR(data.pullRequests[2]!, "unknown")).toBe(false);
  });
  it("distinguishes overdue unfinished issues and waiting reviews from completed work", () => {
    const data = createFixtures(defaultSettings, now);
    expect(overdue(data.issues[0]!, now)).toBe(true);
    expect(overdue(data.issues[1]!, now)).toBe(false);
    expect(overdue({ ...data.issues[0]!, dueDate: null }, now)).toBe(false);
    expect(needsReview(data.pullRequests[2]!, now)).toBe(true);
    expect(needsReview(data.pullRequests[3]!, now)).toBe(false);
    expect(needsReview(data.pullRequests[7]!, now)).toBe(false);
    expect(ageDays("2026-12-01T00:00:00Z", now)).toBe(0);
  });
});
