/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import {
  LayoutDashboard,
  Users,
  Package,
  Settings2,
  RefreshCw,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Layers3,
  History as HistoryIcon,
} from "lucide-react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Dashboard } from "./pages/Dashboard";
import { Reviews } from "./pages/Reviews";
import { Team } from "./pages/Team";
import { Releases } from "./pages/Releases";
import { Settings } from "./pages/Settings";
import { History } from "./pages/History";
import { useAwpStore } from "./store";
import { Avatar, AwpLink, EmptyState } from "./ui";

const navigation = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/reviews", label: "Reviews", icon: PullRequestGlyph.pullRequest },
  { to: "/team", label: "Team", icon: Users },
  { to: "/releases", label: "Releases", icon: Package },
  { to: "/history", label: "История", icon: HistoryIcon },
  { to: "/settings", label: "Settings", icon: Settings2 },
];
export function applyInitialTheme() {
  let dark = true;
  try {
    dark = localStorage.getItem("workdesk.theme") !== "light";
  } catch {
    /* Browser storage can be disabled. */
  }
  document.documentElement.classList.toggle("dark", dark);
}
function Shell() {
  const state = useAwpStore((s) => s);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the cache TTL with the browser clock and focus after background suspension.
  useEffect(() => {
    if (state.expiresAt === null || state.stale) return;
    const timer = window.setTimeout(state.checkCache, Math.max(0, state.expiresAt - Date.now()));
    window.addEventListener("focus", state.checkCache);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", state.checkCache);
    };
  }, [state.expiresAt, state.stale, state.checkCache]);
  const pathname = useLocation({ select: (l) => l.pathname });
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [sidebar, setSidebar] = useState(true);
  const current = navigation.find((n) => n.to === pathname);
  const name =
    state.settings.team.find((m) => m.gitLogin === state.settings.gitLogin)?.name ??
    state.settings.gitLogin;
  function toggleTheme() {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    setDark(next);
    try {
      localStorage.setItem("workdesk.theme", next ? "dark" : "light");
    } catch {
      /* Theme still works without persistence. */
    }
  }
  return (
    <div className="flex h-dvh min-w-0 bg-background font-sans text-foreground">
      <a
        href="#awp-main"
        className="sr-only z-50 rounded bg-background p-3 text-sm focus:not-sr-only focus:absolute"
      >
        Перейти к содержимому
      </a>
      {sidebar && (
        <aside className="hidden w-55 shrink-0 flex-col border-r border-border bg-sidebar md:flex">
          <div className="flex h-17 items-center gap-2.5 border-b border-border px-5">
            <Layers3 className="size-5 text-primary" />
            <span className="text-lg font-semibold tracking-tight">Workdesk</span>
            <span className="ml-auto rounded border border-border px-1.5 py-0.5 text-3xs text-muted-foreground">
              AWP
            </span>
          </div>
          <div className="px-5 pb-2 pt-6 text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            Рабочее место
          </div>
          <nav aria-label="Основная навигация" className="space-y-1 px-3">
            {navigation.map(({ to, label, icon: Icon }) => (
              <AwpLink
                key={to}
                to={to}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${pathname === to ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"}`}
              >
                <Icon className="size-4" />
                {label}
                {to === "/reviews" && state.snapshot && (
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                    {state.snapshot.pullRequests.filter((p) => p.state === "open").length}
                  </span>
                )}
              </AwpLink>
            ))}
          </nav>
          <div className="mt-7 px-5">
            <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
              Область наблюдения
            </p>
            <div className="mt-3 space-y-2.5 text-xs text-muted-foreground">
              {state.settings.repositories.map((repo) => (
                <div key={repo} className="flex items-center gap-2">
                  <PullRequestGlyph.pullRequest className="size-3 shrink-0" />
                  <span className="truncate">{repo.split("/").at(-1)}</span>
                </div>
              ))}
            </div>
            <AwpLink
              to="/settings"
              className="mt-4 inline-block text-xs text-primary hover:underline"
            >
              Настроить источники
            </AwpLink>
          </div>
          <div className="mt-auto border-t border-border px-4 py-4">
            <div className="flex items-center gap-2.5">
              <Avatar name={name} />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium">{name}</p>
                <p className="mt-1 text-xs text-muted-foreground">Локальная рабочая область</p>
              </div>
            </div>
            <p className="mt-4 text-3xs leading-relaxed text-muted-foreground">
              Неофициальный форк на основе T3 Code. Не связан с T3 Tools.
            </p>
          </div>
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-17 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-7">
          <div className="flex items-center gap-3">
            <div className="hidden md:block">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={sidebar ? "Скрыть меню" : "Показать меню"}
                onClick={() => setSidebar(!sidebar)}
              >
                {sidebar ? <PanelLeftClose /> : <PanelLeftOpen />}
              </Button>
            </div>
            <span className="text-sm text-muted-foreground">Workspace</span>
            <span className="text-xs text-muted-foreground">/</span>
            <span className="text-sm font-medium">{current?.label ?? "Страница"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={state.settings.provider === "mock" ? "secondary" : "info"} size="lg">
              {state.settings.provider === "mock" ? "Mock data" : "MCP · только чтение"}
            </Badge>
            <span role="status" className="text-xs tabular-nums text-muted-foreground">
              {state.loading
                ? "Обновление…"
                : state.snapshot
                  ? `${state.stale ? "Данные устарели · " : "Обновлено "}${new Date(state.snapshot.updatedAt).toLocaleTimeString("ru-RU")}`
                  : "Данные не загружены"}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={dark ? "Светлая тема" : "Тёмная тема"}
              onClick={toggleTheme}
            >
              {dark ? <Sun /> : <Moon />}
            </Button>
            <Button
              disabled={state.loading || Boolean(state.operation)}
              onClick={() => void state.refresh()}
            >
              <RefreshCw />
              {state.loading ? "Загрузка…" : "Refresh"}
            </Button>
          </div>
        </header>
        <nav
          aria-label="Навигация на телефоне"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2 md:hidden"
        >
          {navigation.map(({ to, label }) => (
            <AwpLink
              key={to}
              to={to}
              className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${pathname === to ? "bg-accent font-medium" : "text-muted-foreground"}`}
            >
              {label}
            </AwpLink>
          ))}
        </nav>
        <main
          id="awp-main"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto p-4 outline-none md:p-7"
          aria-busy={state.loading}
        >
          {state.storageWarning && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-warning/30 bg-warning/5 p-4 text-sm text-warning-foreground"
            >
              {state.storageWarning}
            </div>
          )}
          {state.error && (
            <div
              role="alert"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium text-destructive-foreground">
                  Не удалось выполнить запрос
                </p>
                <p className="mt-1 text-muted-foreground">{state.error}</p>
                {state.snapshot && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Показан последний успешный снимок:{" "}
                    {new Date(state.snapshot.updatedAt).toLocaleString("ru-RU")}.
                  </p>
                )}
              </div>
              <AwpLink to="/settings" className="text-primary hover:underline">
                Открыть Settings
              </AwpLink>
            </div>
          )}
          {state.notice && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground"
            >
              {state.notice}
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
const rootRoute = createRootRoute({
  component: Shell,
  notFoundComponent: () => (
    <EmptyState>
      Страница не найдена. <AwpLink to="/">Открыть Dashboard</AwpLink>
    </EmptyState>
  ),
  errorComponent: ({ error, reset }) => (
    <div role="alert" className="p-6">
      <p className="mb-4 text-sm">Ошибка интерфейса: {error.message}</p>
      <Button onClick={reset}>Повторить</Button>
    </div>
  ),
});
const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: Dashboard }),
  createRoute({ getParentRoute: () => rootRoute, path: "/reviews", component: Reviews }),
  createRoute({ getParentRoute: () => rootRoute, path: "/team", component: Team }),
  createRoute({ getParentRoute: () => rootRoute, path: "/releases", component: Releases }),
  createRoute({ getParentRoute: () => rootRoute, path: "/history", component: History }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: Settings }),
]);
const router = createRouter({ routeTree, defaultPreload: "intent" });
export function App() {
  return <RouterProvider router={router} />;
}
