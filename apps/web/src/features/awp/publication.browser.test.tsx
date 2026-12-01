import "../../index.css";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { awpStore } from "./store";
import { createFixtures, defaultSettings } from "./fixtures";
import { Reviews } from "./pages/Reviews";
it("shows the exact target and text, cancels without sending, and requires separate keyboard confirmation", async () => {
  await page.viewport(1280, 800);
  const previous = awpStore.getState();
  using _restore = { [Symbol.dispose]: () => awpStore.setState(previous, true) };
  const pr = createFixtures(defaultSettings, Date.parse("2026-12-01T10:00:00Z")).pullRequests.find(
    (r) => r.state === "open",
  )!;
  let writes = 0,
    preparations = 0;
  awpStore.setState({
    settings: { ...defaultSettings, provider: "mcp" },
    snapshot: {
      pullRequests: [pr],
      myIssues: [],
      team: [],
      releases: [],
      updatedAt: "2026-12-01T10:00:00Z",
    },
    reports: [],
    receipts: [],
    loading: false,
    operation: null,
    error: null,
    publication: null,
    decide: async () => {
      preparations++;
      awpStore.setState({
        publication: {
          token: "plan",
          expiresAt: "2026-12-01T10:05:00Z",
          input: {
            prId: pr.id,
            repositoryUrl: pr.repositoryUrl,
            number: pr.number,
            headSha: pr.headSha,
            kind: "approve",
            body: "Reviewed the retry deadline. [awp:marker]",
          },
          baseSha: "b".repeat(40),
          actor: "reviewer",
          url: pr.url,
        },
      });
      return false;
    },
    cancelPublication: () => {
      awpStore.setState({ publication: null });
    },
    confirmPublication: async () => {
      writes++;
      awpStore.setState({ publication: null });
      return true;
    },
  });
  await using screen = await render(<Reviews />);
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  await expect
    .element(page.getByRole("alertdialog").getByRole("link", { name: pr.url }))
    .toHaveAttribute("href", pr.url);
  await expect.element(screen.getByText(`HEAD ${pr.headSha}`, { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Reviewed the retry deadline. [awp:marker]", { exact: true }))
    .toBeVisible();
  expect(writes).toBe(0);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(writes).toBe(0);
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  page.getByRole("button", { name: "Подтвердить и отправить", exact: true }).element().focus();
  await userEvent.keyboard("{Enter}");
  expect(writes).toBe(1);
  expect(preparations).toBe(2);
});
