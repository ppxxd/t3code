// @effect-diagnostics nodeBuiltinImport:off - The real trusted workflow runs against isolated CLI responses, durable JSONL, H2 and HTTP; corporate services are never contacted.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeHttp from "node:http";
import { expect, it } from "vite-plus/test";
import { GigacodeAgent } from "./gigacodeAgent";
import { GoogleReview } from "./googleReview";
import { ReviewReports } from "./reviewReports";
import { FileAwpStorage } from "./fileStorage";
import { H2Projection } from "./h2Projection";
import { storageMiddleware } from "./storagePlugin";
import { HttpCodeReviewTool } from "../../src/features/awp/rpc/review";
import { MockProvider } from "../../src/features/awp/providers/mock";
import { defaultSettings } from "../../src/features/awp/fixtures";
import { contextKey } from "@t3tools/shared/awpHistory";
import { createAwpStore } from "../../src/features/awp/store";
const settings = { ...defaultSettings, provider: "mcp" as const };
const baseSha = "b".repeat(40);
const workflow = NodePath.resolve(
  import.meta.dirname,
  "../../../../infra/awp/google-review/pr-review.js",
);
async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-review-"));
  const configPath = NodePath.join(directory, "config.json"),
    mcpConfigPath = NodePath.join(directory, "mcp.json");
  await NodeFSP.writeFile(
    mcpConfigPath,
    JSON.stringify({
      mcpServers: {
        git: { includeTools: ["get_pr", "list_files", "get_contents"] },
        jira: { includeTools: ["get_issues"] },
      },
    }),
  );
  await NodeFSP.writeFile(
    configPath,
    JSON.stringify({
      schemaVersion: 1,
      executable: process.execPath,
      mcpConfigPath,
      readOnlyCredentials: true,
      gitServers: ["git"],
      jiraServers: ["jira"],
    }),
  );
  const provider = new MockProvider(settings, [], undefined, 0);
  const pr = (await provider.getPullRequests()).find((row) => row.state === "open")!;
  const file = pr.files[0]!,
    line = file.lines.find((row) => row.kind === "added")!.newLine!;
  const finding = {
    severity: "Required",
    origin: "introduced",
    title: "Bound retries",
    file: file.path,
    line,
    changedLine: true,
    scenario: "A request fails.",
    proof: "Retries are unbounded.",
    impact: "Request can hang.",
    fix: "Add a deadline.",
  };
  const tools = ["mcp__git__get_pr", "mcp__git__list_files", "mcp__git__get_contents"];
  const discovery = {
    status: "ready",
    servers: ["git"],
    readTools: tools,
    capabilities: {
      pr: true,
      files: true,
      diff: true,
      content: true,
      compare: true,
      commits: true,
      repositoryFiles: true,
      checks: true,
      comments: true,
      issues: false,
    },
    limitations: [],
    reason: "",
  };
  const scope = {
    status: "ready",
    url: pr.url,
    provider: "github",
    host: new URL(pr.url).host,
    repository: new URL(pr.repositoryUrl).pathname.slice(1),
    number: String(pr.number),
    title: "Fix <script>unsafe</script>",
    intent: "Bound request time",
    state: "open",
    purpose: {
      status: "supported",
      userNeed: "Avoid hanging requests",
      before: "Unbounded retries",
      after: "Bounded retries",
      implementation: "Add a deadline",
      sources: [{ kind: "pr", reference: pr.url }],
      specStatus: "not_found",
    },
    commitSubjects: [],
    baseSha,
    diffBaseSha: baseSha,
    diffBaseVerified: true,
    headSha: pr.headSha,
    fileCount: pr.files.length,
    completeFileList: true,
    files: pr.files.map((f) => ({ path: f.path, status: "modified", patchAvailable: true })),
    reviewGuidance: "",
    priorFindings: [],
    reviewHistoryAvailable: true,
    risk: "low",
    riskReasons: [],
    profiles: [],
    checksStatus: "success",
    checksSummary: "Passed",
    limitations: [],
  };
  const patterns = [
    {
      name: "Adapter",
      status: "matched",
      basis: `docs/design.md:8@${baseSha}`,
      evidence: `${pr.files[0]!.path}:${line}@${pr.headSha}`,
      assessment: "External calls stay behind the adapter.",
    },
  ];
  const coverage = pr.files.map((file) => ({
    path: file.path,
    status: "reviewed",
    evidence: "Read the complete diff and affected request path.",
    scenarios: ["deadline"],
  }));
  const plan = {
    status: "complete",
    skills: [],
    scenarios: [
      {
        id: "deadline",
        description: "Bound failed requests",
        paths: pr.files.map((file) => file.path),
        roles: ["behavior"],
      },
    ],
    checks: [
      {
        id: "retry-test",
        name: "Retry deadline test",
        command: "node --test tests/retry.test.js",
        reason: "Retry behavior changed",
        required: true,
      },
    ],
    limitations: [],
  };
  const testEvidence = {
    status: "complete",
    results: [
      {
        id: "retry-test",
        status: "passed",
        kind: "ci",
        snapshot: pr.headSha,
        command: plan.checks[0]!.command,
        source: `${pr.url}/checks/1`,
        exitCode: -1,
        summary: "CI retry test passed.",
      },
    ],
    limitations: [],
  };
  const mode = { stale: false, invalidLine: false, partial: false, closed: false };
  const calls: { method: string; step?: string | undefined; allowed: string }[] = [];
  const agent = new GigacodeAgent(
    { configPath, directory: NodePath.join(directory, "runs") },
    async (input) => {
      if (input.args.includes("--version")) return "26.11.141";
      const request = JSON.parse(input.stdin),
        step = request.input?.stepId;
      const allowed = input.args[input.args.indexOf("--allowed-tools") + 1]!;
      calls.push({ method: request.method, step, allowed });
      let data: unknown;
      if (request.method === "getReviewTarget")
        data = {
          schemaVersion: 1,
          method: "getReviewTarget",
          data: {
            pr: { ...pr, state: mode.closed ? "closed" : "open" },
            completeDiff: true,
            baseSha,
            diffBaseSha: baseSha,
          },
        };
      else if (step === "mcp-discovery") data = discovery;
      else if (step === "pr-scope") data = scope;
      else if (step === "review-plan") data = plan;
      else if (step === "test-evidence") data = testEvidence;
      else if (step === "check-pr-head")
        data = {
          status: mode.stale ? "changed" : "same",
          headSha: mode.stale ? "c".repeat(40) : pr.headSha,
          baseSha,
          reason: "",
        };
      else if (step === "verify-findings")
        data = {
          findings: [{ ...finding, line: mode.invalidLine ? 99999 : line }],
          patterns,
          limitations: [],
        };
      else
        data = {
          status: mode.partial ? "partial" : "complete",
          findings: step === "review-security" ? [finding] : [],
          checks: ["Read source"],
          coverage,
          ...(step === "review-design" ? { patterns } : {}),
          limitations: mode.partial ? ["Limited context"] : [],
        };
      return JSON.stringify([
        ...(step === "mcp-discovery"
          ? []
          : [
              {
                type: "assistant",
                message: { content: [{ type: "tool_use", id: "read", name: tools[0] }] },
              },
              {
                type: "user",
                message: {
                  content: [{ type: "tool_result", tool_use_id: "read", is_error: false }],
                },
              },
            ]),
        {
          type: "result",
          subtype: "success",
          is_error: false,
          permission_denials: [],
          structured_result: data,
        },
      ]);
    },
  );
  const stores: FileAwpStorage[] = [];
  const open = () => {
    const storage = new FileAwpStorage(NodePath.join(directory, "data"), new H2Projection());
    stores.push(storage);
    return storage;
  };
  const storage = open(),
    reports = new ReviewReports(NodePath.join(directory, "reports"));
  const review = new GoogleReview(agent, storage, reports, workflow);
  return {
    directory,
    pr,
    mode,
    calls,
    storage,
    reports,
    review,
    open,
    async [Symbol.asyncDispose]() {
      await Promise.allSettled(stores.map((s) => s.close()));
      await NodeFSP.rm(directory, { recursive: true, force: true });
    },
  };
}
it("runs Google Review through HTTP, verifies escaped HTML, persists the full report and restores it through H2", async () => {
  await using env = await setup();
  const middleware = storageMiddleware(env.storage, undefined, env.review);
  const server = NodeHttp.createServer((request, response) =>
    middleware(request, response, () => {
      response.writeHead(404);
      response.end();
    }),
  );
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No address");
    const origin = `http://127.0.0.1:${address.port}`;
    const tool = new HttpCodeReviewTool(settings, (url, init) =>
      fetch(new URL(String(url), origin), init),
    );
    const report = await tool.run(env.pr);
    expect(report.source).toBe("google");
    expect(report.complete).toBe(true);
    expect(report.findings).toHaveLength(1);
    expect(env.calls.find((c) => c.step === "mcp-discovery")!.allowed).toBe("tool_search");
    expect(env.calls.every((c) => !/write_file|run_shell_command|read_file/.test(c.allowed))).toBe(
      true,
    );
    const html = await env.reports.read(report.reportId!);
    expect(html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<table>");
    expect(html).toContain(env.pr.headSha);
    expect(html).toContain("Соответствие паттернам");
    expect(html).toContain("Adapter — соответствует");
    expect(html).toContain("План ревью и навыки");
    expect(html).toContain("Покрытие файлов и сценариев");
    expect(html).toContain("CI retry test passed.");
    expect(env.calls.findIndex((call) => call.step === "review-plan")).toBeLessThan(
      env.calls.findIndex((call) => call.step === "review-security"),
    );
    const url = origin + "/api/awp/reports/" + report.reportId;
    expect((await fetch(url)).status).toBe(401);
    const session = await fetch(origin + "/api/awp/session", { headers: { "x-awp-client": "1" } });
    const cookie = session.headers.get("set-cookie")!.split(";")[0]!;
    const response = await fetch(url, { headers: { cookie } });
    expect(await response.text()).toBe(html);
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(
      (await fetch(url, { headers: { cookie, origin: "https://outside.invalid" } })).status,
    ).toBe(403);
    await env.storage.close();
    const restored = env.open();
    const artifacts = await restored.listReviews(contextKey(settings));
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.report).toEqual(report);
    const store = createAwpStore({
      storage: restored,
      autoBackfill: false,
      settingsRepository: {
        load: () => ({ schemaVersion: 2, settings, reviews: [], receipts: [] }),
        save: () => {},
      },
    });
    await store.getState().initialize();
    expect(store.getState().reports).toEqual([report]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it.each(["stale", "invalidLine", "closed"] as const)(
  "rejects %s targets or findings without saving a report",
  async (kind) => {
    await using env = await setup();
    env.mode[kind] = true;
    await expect(
      env.review.run(settings, {
        prId: env.pr.id,
        repositoryUrl: env.pr.repositoryUrl,
        number: env.pr.number,
        headSha: env.pr.headSha,
      }),
    ).rejects.toMatchObject({ code: kind === "stale" ? "STALE_HEAD" : "INVALID_RESPONSE" });
    expect(await env.storage.listReviews(contextKey(settings))).toEqual([]);
  },
);
it("labels incomplete coverage and blocks cancelled runs", async () => {
  await using env = await setup();
  env.mode.partial = true;
  const input = {
    prId: env.pr.id,
    repositoryUrl: env.pr.repositoryUrl,
    number: env.pr.number,
    headSha: env.pr.headSha,
  };
  const report = await env.review.run(settings, input);
  expect(report.complete).toBe(false);
  expect(report.limitations!.length).toBeGreaterThan(0);
  expect((await env.storage.listReviews(contextKey(settings)))[0]!.verdict).toBe("incomplete");
  const controller = new AbortController();
  controller.abort();
  await expect(env.review.run(settings, input, controller.signal)).rejects.toThrow();
  expect(await env.storage.listReviews(contextKey(settings))).toHaveLength(1);
});
