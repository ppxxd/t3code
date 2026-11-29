import { expect, it } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { defaultSettings, createFixtures } from "./fixtures";
import { mapRelease, mapTeam } from "./mapping";
import { Team } from "./pages/Team";
import { Releases } from "./pages/Releases";
import { awpStore } from "./store";

it.each([
  {
    name: "Team",
    Component: Team,
    empty: "Добавьте людей в Settings и обновите данные.",
    loaded: "Андрей Крутских",
  },
  {
    name: "Releases",
    Component: Releases,
    empty: "Нет fix version в выбранной области. Проверьте Jira-проекты и нажмите Refresh.",
    loaded: "Platform 2.8",
  },
])(
  "renders $name before Refresh resolves and then shows the new snapshot",
  async ({ name, Component, empty, loaded }) => {
    const previous = awpStore.getState();
    using _restore = { [Symbol.dispose]: () => awpStore.setState(previous, true) };
    awpStore.setState({ snapshot: null, settings: defaultSettings });
    await using screen = await render(<Component />);
    await expect.element(screen.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect.element(screen.getByText(empty, { exact: true })).toBeVisible();
    const now = Date.parse("2026-11-29T12:00:00Z");
    const data = createFixtures(defaultSettings, now);
    await act(() =>
      awpStore.setState({
        snapshot: {
          pullRequests: data.pullRequests,
          myIssues: data.issues.filter((i) => i.assignee === "andrey"),
          team: mapTeam(defaultSettings, data.issues, data.pullRequests),
          releases: data.releases.map((r) => mapRelease(r, data.issues, defaultSettings.team, now)),
          updatedAt: "2026-11-29T12:00:00Z",
        },
      }),
    );
    await expect.element(screen.getByRole("heading", { name: loaded, exact: true })).toBeVisible();
  },
);
