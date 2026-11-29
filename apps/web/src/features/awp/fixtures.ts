/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import type { JiraIssue, PullRequest, Release, Settings } from "./domain";

export const defaultSettings: Settings = {
  repositories: [
    "https://github.com/acme/platform-api",
    "https://github.com/acme/workspace-web",
    "https://github.com/acme/design-system",
  ],
  jiraUrl: "https://acme.atlassian.net",
  jiraProjects: ["PLAT"],
  jiraBoards: ["Platform"],
  gitLogin: "andrey",
  jiraLogin: "andrey",
  provider: "mock",
  mockFailure: false,
  team: [
    {
      id: "andrey",
      name: "Андрей Крутских",
      gitLogin: "andrey",
      jiraLogin: "andrey",
      role: "Team Lead",
    },
    { id: "anna", name: "Анна Смирнова", gitLogin: "anna-s", jiraLogin: "anna", role: "Frontend" },
    { id: "max", name: "Максим Волков", gitLogin: "max-v", jiraLogin: "max", role: "Backend" },
    {
      id: "elena",
      name: "Елена Ким",
      gitLogin: "elena-k",
      jiraLogin: "elena",
      role: "QA Engineer",
    },
    {
      id: "dmitry",
      name: "Дмитрий Орлов",
      gitLogin: "dima-o",
      jiraLogin: "dmitry",
      role: "Backend",
    },
    {
      id: "sofia",
      name: "София Лебедева",
      gitLogin: "sofia-l",
      jiraLogin: "sofia",
      role: "Product Owner",
    },
  ],
};
const prTitles = [
  "Add idempotency keys to payment retries",
  "Новый обзор активности команды",
  "Fix session refresh race condition",
  "Migrate audit events to outbox pattern",
  "Обновить токены дизайн-системы",
  "Add release readiness endpoint",
  "Reduce dashboard query waterfall",
  "Исправить фильтр задач без исполнителя",
  "Support cursor pagination for events",
  "Add keyboard navigation to command menu",
  "Рефакторинг прав доступа к проекту",
  "Improve webhook delivery diagnostics",
  "Add contract tests for Jira mapping",
  "Вынести настройки уведомлений",
  "Fix duplicate background jobs",
  "Cache repository permissions",
  "Добавить bulk actions для задач",
  "Upgrade tracing instrumentation",
  "Improve empty states in release view",
  "Fix timezone conversion in due dates",
  "Тесты восстановления соединения",
  "Add component ownership mapping",
  "Normalize GitLab review states",
  "Показывать CI diagnostics в PR",
];
const issueTitles = [
  "Подготовить план релиза",
  "Implement payment retry policy",
  "Обновить навигацию рабочего места",
  "Проверить миграцию схемы событий",
  "Согласовать контракт SSO",
  "Add release readiness API",
  "Исправить повторную отправку webhook",
  "Оптимизировать список репозиториев",
  "Обновить регрессионные сценарии",
  "Добавить аудит действий пользователя",
  "Уточнить критерии приёмки",
  "Fix stale permissions cache",
  "Проверить доступность фильтров",
  "Обновить runbook развёртывания",
  "Подготовить нагрузочный стенд",
  "Добавить мониторинг задержек",
  "Документировать API событий",
  "Проверить часовые пояса",
  "Вынести feature flags",
  "Закрыть замечания по безопасности",
  "Согласовать зависимости команд",
  "Add contract tests for billing",
  "Подготовить release notes",
  "Разобрать обратную связь бета-теста",
];
const dateAt = (now: number, days: number) => new Date(now + days * 86_400_000).toISOString();
export function createFixtures(
  settings: Settings,
  now = Date.now(),
): { pullRequests: PullRequest[]; issues: JiraIssue[]; releases: Release[] } {
  const pullRequests = prTitles.map((title, i): PullRequest => {
    const repositoryUrl = defaultSettings.repositories[i % 3]!;
    const author = defaultSettings.team[i % 6]!.gitLogin;
    const path = `src/${i % 2 === 0 ? "services" : "features"}/${["payments", "activity", "session", "events"][i % 4]}.ts`;
    const code = [
      {
        kind: "context",
        oldLine: 18,
        newLine: 18,
        text: "export async function loadActivity(client: ApiClient) {",
      },
      { kind: "removed", oldLine: 19, newLine: null, text: "  return client.fetchActivity();" },
      {
        kind: "added",
        oldLine: null,
        newLine: 19,
        text: "  const result = await client.fetchActivity({ retries: 3 });",
      },
      {
        kind: "added",
        oldLine: null,
        newLine: 20,
        text: "  return result.items.map(normalizeActivity);",
      },
      { kind: "context", oldLine: 20, newLine: 21, text: "}" },
    ] as const;
    return {
      id: `pr-${i + 1}`,
      number: 248 + i,
      repositoryUrl,
      repository: repositoryUrl.split("/").slice(-2).join("/"),
      url: `${repositoryUrl}/pull/${248 + i}`,
      title,
      author,
      description: `${title}\n\nИзменение для платформенного релиза: единый контракт данных, обработка ошибок и обратная совместимость.\n\nПроверка: unit-тесты, контрактные тесты и ручной smoke-сценарий. Это демонстрационный PR; diff: сокращённый пример для интерфейса.`,
      reviewers: [i % 3 === 0 ? "anna-s" : "andrey"],
      state: i === 7 || i === 19 ? "draft" : i === 22 ? "merged" : i === 23 ? "closed" : "open",
      reviewState: i % 8 === 3 ? "approved" : i % 8 === 4 ? "changes_requested" : "pending",
      ci: (["passed", "passed", "failed", "running", "passed", "pending"] as const)[i % 6]!,
      createdAt: dateAt(now, -(i % 9) - 1),
      updatedAt: dateAt(now, -(i % 3)),
      lastReviewedAt: i % 8 === 3 || i % 8 === 4 ? dateAt(now, -1) : null,
      additions: 42 + i * 17,
      deletions: 8 + i * 3,
      commentCount: i % 7,
      headSha: `${(i + 1).toString(16).padStart(40, "0")}`,
      files: [
        { path, additions: 31 + i * 17, deletions: 8 + i * 3, lines: code },
        {
          path: path.replace(".ts", ".test.ts"),
          additions: 11,
          deletions: 0,
          lines: [
            {
              kind: "added",
              oldLine: null,
              newLine: 1,
              text: 'it("maps activity records", async () => {',
            },
            {
              kind: "added",
              oldLine: null,
              newLine: 2,
              text: "  expect(await loadActivity(client)).toEqual(expected);",
            },
            { kind: "added", oldLine: null, newLine: 3, text: "});" },
          ],
        },
      ],
    };
  });
  const releases: Release[] = [
    {
      id: "r1",
      name: "Platform 2.8",
      project: "PLAT",
      targetDate: dateAt(now, 7).slice(0, 10),
      description: "Надёжность платежей и новая рабочая область",
    },
    {
      id: "r2",
      name: "Platform 2.9",
      project: "PLAT",
      targetDate: dateAt(now, 21).slice(0, 10),
      description: "События, аналитика и контроль доступа",
    },
    {
      id: "r3",
      name: "Platform 3.0",
      project: "PLAT",
      targetDate: dateAt(now, 45).slice(0, 10),
      description: "Единая платформа командных процессов",
    },
  ];
  const issues = Array.from({ length: 42 }, (_, i): JiraIssue => {
    let status = (
      ["in_progress", "done", "review", "blocked", "todo", "in_progress", "done"] as const
    )[i % 7]!;
    if (i < 14 && status === "todo") status = "done";
    if (i >= 28 && status === "done") status = "todo";
    return {
      id: `issue-${i + 1}`,
      key: `PLAT-${1201 + i}`,
      project: "PLAT",
      board: "Platform",
      title: `${issueTitles[i % issueTitles.length]}${i >= issueTitles.length ? " · этап 2" : ""}`,
      status,
      priority: (["high", "medium", "low", "critical"] as const)[i % 4]!,
      assignee: i === 26 ? "anna" : i % 13 === 12 ? null : defaultSettings.team[i % 6]!.jiraLogin,
      fixVersion: releases[Math.floor(i / 14)]!.name,
      component: ["API", "Workspace", "Infrastructure", "Identity"][i % 4]!,
      dueDate: dateAt(now, (i % 11) - 3).slice(0, 10),
      blockers:
        status === "blocked"
          ? [
              i % 2
                ? "Ожидаем контракт SSO от команды Identity"
                : "Нет доступа к тестовому окружению",
            ]
          : [],
      url: `${settings.jiraUrl.replace(/\/$/, "")}/browse/PLAT-${1201 + i}`,
    };
  });
  return { pullRequests, issues, releases };
}
