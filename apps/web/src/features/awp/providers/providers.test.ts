import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { Snapshot } from "../domain";
import { defaultSettings } from "../fixtures";
import { MockCodeReviewTool } from "./codeReview";
import { buildAgentRequest, McpAgentProvider, parseAgentResponse, responses } from "./mcp";
import { MockProvider } from "./mock";

const isSnapshot = Schema.is(Snapshot);
const now = Date.parse("2026-11-29T12:00:00Z");
const mock = (settings = defaultSettings) =>
  new MockProvider(settings, [], new MockCodeReviewTool(), 0, now);
describe("AWP providers", () => {
  it("returns a coherent scoped snapshot, including unassigned issues", async () => {
    const provider = mock();
    const pullRequests = await provider.getPullRequests();
    const myIssues = await provider.getMyJiraIssues();
    const team = await provider.getTeamActivity();
    const releases = await provider.getReleaseSummary();
    expect(
      isSnapshot({
        pullRequests,
        myIssues,
        team,
        releases,
        updatedAt: "2026-11-29T12:00:00Z",
      }),
    ).toBe(true);
    expect(pullRequests).toHaveLength(24);
    expect(team).toHaveLength(6);
    expect(releases).toHaveLength(3);
    expect(releases.flatMap((r) => r.issues)).toHaveLength(42);
    expect(releases.flatMap((r) => r.unassigned).length).toBeGreaterThan(0);
    expect(myIssues.every((i) => i.assignee === defaultSettings.jiraLogin)).toBe(true);
    const scoped = mock({ ...defaultSettings, repositories: [defaultSettings.repositories[0]!] });
    expect(
      (await scoped.getPullRequests()).every((p) => p.repository === "acme/platform-api"),
    ).toBe(true);
    const unknown = mock({ ...defaultSettings, repositories: [], jiraProjects: ["UNKNOWN"] });
    expect(await unknown.getPullRequests()).toEqual([]);
    expect(await unknown.getMyJiraIssues()).toEqual([]);
    expect(await unknown.getReleaseSummary()).toEqual([]);
  });
  it("keeps review decisions and inline comments through a provider refresh", async () => {
    const provider = mock();
    const pr = (await provider.getPullRequests())[0]!;
    const report = await provider.runCodeReview({ prId: pr.id, headSha: pr.headSha });
    const finding = report.findings[0]!;
    const comment = await provider.commentOnPR({
      prId: pr.id,
      headSha: pr.headSha,
      body: finding.body,
      inline: { file: finding.file, line: finding.line, side: "RIGHT" },
    });
    const decision = await provider.approvePR({
      prId: pr.id,
      headSha: pr.headSha,
      decision: "request_changes",
      body: "Добавить тест отмены",
    });
    const restored = new MockProvider(
      defaultSettings,
      [comment, decision],
      new MockCodeReviewTool(),
      0,
      now,
    );
    const updated = (await restored.getPullRequests())[0]!;
    expect(updated.commentCount).toBe(pr.commentCount + 1);
    expect(updated.reviewState).toBe("changes_requested");
    expect(updated.lastReviewedAt).toBe(decision.createdAt);
    expect(report.headSha).toBe(pr.headSha);
  });
  it("rejects stale heads, invalid diff locations and blank change requests", async () => {
    const provider = mock();
    const pr = (await provider.getPullRequests())[0]!;
    await expect(
      provider.approvePR({ prId: pr.id, headSha: "stale", decision: "approve", body: "" }),
    ).rejects.toMatchObject({ code: "STALE_HEAD" });
    await expect(
      provider.commentOnPR({
        prId: pr.id,
        headSha: pr.headSha,
        body: "check",
        inline: { file: pr.files[0]!.path, line: 999, side: "RIGHT" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_ACTION" });
    await expect(
      provider.approvePR({
        prId: pr.id,
        headSha: pr.headSha,
        decision: "request_changes",
        body: "  ",
      }),
    ).rejects.toMatchObject({ code: "INVALID_ACTION" });
    const draft = (await provider.getPullRequests()).find((p) => p.state === "draft")!;
    await expect(
      provider.runCodeReview({ prId: draft.id, headSha: draft.headSha }),
    ).rejects.toMatchObject({ code: "INVALID_ACTION" });
  });
  it("surfaces simulated failures and respects cancellation", async () => {
    await expect(
      mock({ ...defaultSettings, mockFailure: true }).getPullRequests(),
    ).rejects.toMatchObject({ code: "MOCK_FAILURE" });
    const controller = new AbortController();
    controller.abort();
    await expect(mock().getPullRequests({ signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("provides method-specific JSON schemas and validates external responses", () => {
    for (const method of Object.keys(responses) as (keyof typeof responses)[]) {
      const request = buildAgentRequest(method, defaultSettings);
      expect(request.responseSchema).toHaveProperty("schema");
      expect(request.prompt).toContain(method);
    }
    expect(
      parseAgentResponse(
        "getPullRequests",
        '{"schemaVersion":1,"method":"getPullRequests","data":[]}',
      ),
    ).toEqual([]);
    for (const bad of [
      "```json\n{}\n```",
      { schemaVersion: 1, method: "getMyJiraIssues", data: [] },
      { schemaVersion: 2, method: "getPullRequests", data: [] },
      { schemaVersion: 1, method: "getPullRequests", data: [{ id: "missing-fields" }] },
    ]) {
      expect(() => parseAgentResponse("getPullRequests", bad)).toThrowError(/JSON/);
    }
  });
  it("never silently falls back to mock when MCP is unavailable", async () => {
    await expect(
      new McpAgentProvider({ ...defaultSettings, provider: "mcp" }).getPullRequests(),
    ).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    const provider = new McpAgentProvider(defaultSettings, {
      execute: async () => ({ schemaVersion: 1, method: "getPullRequests", data: [] }),
    });
    expect(await provider.getPullRequests()).toEqual([]);
  });
  it("rejects a receipt for different comment content and a mock report from MCP", async () => {
    const pr = (await mock().getPullRequests())[0]!;
    const input = { prId: pr.id, headSha: pr.headSha, body: "Expected comment", inline: null };
    const receipt = {
      ...input,
      id: "receipt-1",
      kind: "comment",
      body: "Different comment",
      source: "mcp",
      createdAt: "2026-11-29T12:00:00Z",
    };
    const wrongComment = new McpAgentProvider(defaultSettings, {
      execute: async () => ({ schemaVersion: 1, method: "commentOnPR", data: receipt }),
    });
    await expect(wrongComment.commentOnPR(input)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    const report = await mock().runCodeReview({ prId: pr.id, headSha: pr.headSha });
    const wrongSource = new McpAgentProvider(defaultSettings, {
      execute: async () => ({ schemaVersion: 1, method: "runCodeReview", data: report }),
    });
    await expect(
      wrongSource.runCodeReview({ prId: pr.id, headSha: pr.headSha }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
