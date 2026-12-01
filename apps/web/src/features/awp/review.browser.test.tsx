import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { awpStore } from "./store";
import { defaultSettings, createFixtures } from "./fixtures";
import { Reviews } from "./pages/Reviews";
import { MockCodeReviewTool } from "./providers/codeReview";
it("runs read-only MCP review from the card while allowing preparation and keeping inline publication disabled and showing incomplete coverage", async () => {
  const previous = awpStore.getState();
  using _restore = { [Symbol.dispose]: () => awpStore.setState(previous, true) };
  const fixtures = createFixtures(defaultSettings, Date.parse("2026-11-30T12:00:00Z"));
  const pr = fixtures.pullRequests.find((row) => row.state === "open")!;
  const report = {
    ...(await new MockCodeReviewTool().run(pr)),
    source: "google" as const,
    complete: false,
    limitations: ["One source was unavailable"],
    reportId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  };
  let requested: string | undefined;
  awpStore.setState({
    settings: { ...defaultSettings, provider: "mcp" },
    snapshot: {
      pullRequests: [pr],
      myIssues: [],
      team: [],
      releases: [],
      updatedAt: "2026-11-30T12:00:00Z",
    },
    reports: [],
    loading: false,
    operation: null,
    runReview: async (target) => {
      requested = target.headSha;
      awpStore.setState({ reports: [report] });
      return true;
    },
  });
  await using screen = await render(<Reviews />);
  await expect
    .element(screen.getByRole("button", { name: "Запустить Code Review", exact: true }))
    .toBeEnabled();
  await screen.getByRole("button", { name: "Запустить Code Review", exact: true }).click();
  expect(requested).toBe(pr.headSha);
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Проверка неполная. Отсутствие замечаний не подтверждает готовность PR.");
  await expect
    .element(screen.getByRole("link", { name: "Полный HTML-отчёт" }))
    .toHaveAttribute("href", "/api/awp/reports/" + report.reportId);
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await expect
    .element(screen.getByRole("button", { name: "Принять и добавить inline", exact: true }).first())
    .toBeDisabled();
});
