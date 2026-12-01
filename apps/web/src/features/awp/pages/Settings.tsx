/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { HttpsUrl, Settings as SettingsSchema, type Settings as SettingsType } from "../domain";
import { repositoryKey } from "../mapping";
import type { AgentStatus } from "@t3tools/contracts/awpData";
import { HttpAgentTransport } from "../rpc/agent";
import { useAwpStore } from "../store";
import { EmptyState, PageTitle, Panel, SelectControl } from "../ui";

const isHttpsUrl = Schema.is(HttpsUrl);
const isSettings = Schema.is(SettingsSchema);
const list = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];
export function Settings() {
  const settings = useAwpStore((s) => s.settings);
  return <SettingsForm key={JSON.stringify(settings)} initial={settings} />;
}
function SettingsForm({ initial }: { initial: SettingsType }) {
  const saveSettings = useAwpStore((s) => s.saveSettings);
  const [draft, setDraft] = useState(initial);
  const [agentStatus, setAgentStatus] = useState<AgentStatus | null>(null);
  const [checking, setChecking] = useState(false);
  async function checkAgent() {
    setChecking(true);
    try {
      setAgentStatus(await new HttpAgentTransport().status());
    } catch {
      setAgentStatus({
        schemaVersion: 1,
        state: "unavailable",
        version: null,
        readOnly: true,
        message: "Не удалось проверить настройку GigaCode. Проверьте локальный сервер AWP.",
      });
    }
    setChecking(false);
  }
  const [repository, setRepository] = useState("");
  const [projects, setProjects] = useState(initial.jiraProjects.join(", "));
  const [boards, setBoards] = useState(initial.jiraBoards.join(", "));
  const [error, setError] = useState<string | null>(null);
  function addRepository() {
    const url = repository.trim().replace(/\/+$/, "");
    if (!isHttpsUrl(url)) {
      setError("Укажите полный HTTPS URL репозитория.");
      return;
    }
    if (draft.repositories.some((r) => repositoryKey(r) === repositoryKey(url))) {
      setError("Репозиторий уже добавлен.");
      return;
    }
    setDraft({ ...draft, repositories: [...draft.repositories, url] });
    setRepository("");
    setError(null);
  }
  function save() {
    const candidate = {
      ...draft,
      jiraUrl: draft.jiraUrl.trim().replace(/\/+$/, ""),
      gitLogin: draft.gitLogin.trim(),
      jiraLogin: draft.jiraLogin.trim(),
      jiraProjects: list(projects),
      jiraBoards: list(boards),
      team: draft.team.map((p) => ({
        ...p,
        name: p.name.trim(),
        gitLogin: p.gitLogin.trim(),
        jiraLogin: p.jiraLogin.trim(),
        role: p.role.trim(),
      })),
    };
    if (repository.trim()) {
      setError("Добавьте введённый репозиторий кнопкой «Добавить» перед сохранением.");
      return;
    }
    if (!isSettings(candidate)) {
      setError("Проверьте HTTPS URL Jira, свои логины и все поля участников команды.");
      return;
    }
    if (
      new Set(candidate.team.map((p) => p.gitLogin.toLowerCase())).size !== candidate.team.length ||
      new Set(candidate.team.map((p) => p.jiraLogin.toLowerCase())).size !== candidate.team.length
    ) {
      setError("Логины Git и Jira в команде должны быть уникальны.");
      return;
    }
    saveSettings(candidate);
    setError(null);
  }
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(initial) ||
    projects !== initial.jiraProjects.join(", ") ||
    boards !== initial.jiraBoards.join(", ") ||
    Boolean(repository);
  return (
    <>
      <PageTitle
        title="Settings"
        subtitle="Область наблюдения, команда и источник данных. Настройки сохраняются в текущем браузере."
        action={
          <div className="flex items-center gap-3">
            {dirty && (
              <span className="text-xs text-muted-foreground">Есть несохранённые изменения</span>
            )}
            <Button onClick={save}>
              <Save />
              Сохранить настройки
            </Button>
          </div>
        }
      />
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive-foreground"
        >
          {error}
        </div>
      )}
      <div className="max-w-6xl space-y-6">
        <Panel title="Источник данных">
          <div className="grid gap-5 p-5 sm:grid-cols-[15rem_minmax(0,1fr)]">
            <div>
              <p className="mb-2 text-sm font-medium">Провайдер</p>
              <SelectControl
                label="Провайдер данных"
                value={draft.provider}
                onChange={(provider) =>
                  setDraft({ ...draft, provider: provider === "mcp" ? "mcp" : "mock" })
                }
                options={[
                  { value: "mock", label: "Mock · локальные данные" },
                  { value: "mcp", label: "MCP · GigaCode" },
                ]}
              />
            </div>
            <div className="text-sm leading-relaxed text-muted-foreground">
              {draft.provider === "mock"
                ? "Демонстрационный набор: 24 PR, 42 задачи, 6 участников, 3 релиза. Настройки ограничивают область данных; неизвестные репозитории и проекты дают пустой результат."
                : "Refresh читает Git и Jira через GigaCode; Google Review готовит отчёт. Публикация в GitHub требует отдельной серверной настройки и подтверждения каждого действия."}
            </div>
          </div>
          {draft.provider === "mcp" && (
            <div className="space-y-3 border-t border-border p-5">
              <Button variant="outline" disabled={checking} onClick={() => void checkAgent()}>
                {checking ? "Проверка…" : "Проверить настройку GigaCode"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Проверка не запускает модель или MCP. Доступ к данным проверяется при Refresh.
              </p>
              {agentStatus && (
                <p role="status" className="text-sm text-muted-foreground">
                  {agentStatus.message}
                  {agentStatus.version ? ` Версия ${agentStatus.version}.` : ""}
                </p>
              )}
            </div>
          )}
          <div className="flex items-start gap-3 border-t border-border p-5">
            <Checkbox
              id="mock-failure"
              checked={draft.mockFailure}
              onCheckedChange={(mockFailure) =>
                setDraft({ ...draft, mockFailure: Boolean(mockFailure) })
              }
            />
            <label htmlFor="mock-failure" className="cursor-pointer text-sm">
              <span className="font-medium">Симулировать ошибку Mock-провайдера</span>
              <span className="mt-1 block text-muted-foreground">
                Для проверки ошибок Refresh и действий ревью. Выключите и сохраните для
                восстановления.
              </span>
            </label>
          </div>
        </Panel>
        <Panel title="Отслеживаемые репозитории" detail={`${draft.repositories.length}`}>
          <div className="divide-y divide-border">
            {draft.repositories.map((repo) => (
              <div key={repo} className="flex items-center gap-3 px-5 py-3">
                <span className="min-w-0 flex-1 break-all font-mono text-sm">{repo}</span>
                <Button
                  variant="ghost-destructive"
                  size="icon-sm"
                  aria-label={`Удалить ${repo}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      repositories: draft.repositories.filter((r) => r !== repo),
                    })
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {!draft.repositories.length && (
              <EmptyState>Добавьте репозитории, за которыми хотите следить.</EmptyState>
            )}
          </div>
          <form
            className="flex flex-wrap gap-2 border-t border-border p-5"
            onSubmit={(e) => {
              e.preventDefault();
              addRepository();
            }}
          >
            <div className="min-w-60 flex-1">
              <Input
                aria-label="URL нового репозитория"
                placeholder="https://github.com/company/repository"
                value={repository}
                onChange={(e) => setRepository(e.target.value)}
              />
            </div>
            <Button variant="outline" type="submit">
              <Plus />
              Добавить
            </Button>
          </form>
        </Panel>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Panel title="Jira">
            <div className="space-y-5 p-5">
              <label className="block text-sm">
                <span className="mb-2 block font-medium">URL Jira</span>
                <Input
                  aria-label="URL Jira"
                  value={draft.jiraUrl}
                  onChange={(e) => setDraft({ ...draft, jiraUrl: e.target.value })}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-2 block font-medium">Проекты через запятую</span>
                <Input
                  aria-label="Проекты Jira"
                  placeholder="PLAT, MOBILE"
                  value={projects}
                  onChange={(e) => setProjects(e.target.value)}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-2 block font-medium">Доски через запятую</span>
                <Input
                  aria-label="Доски Jira"
                  placeholder="Platform"
                  value={boards}
                  onChange={(e) => setBoards(e.target.value)}
                />
                <span className="mt-2 block text-xs text-muted-foreground">
                  Пустой список досок: все доски выбранных проектов.
                </span>
              </label>
            </div>
          </Panel>
          <Panel title="Фильтр «мои»">
            <div className="space-y-5 p-5">
              <label className="block text-sm">
                <span className="mb-2 block font-medium">Мой логин в Git</span>
                <Input
                  aria-label="Мой логин Git"
                  value={draft.gitLogin}
                  onChange={(e) => setDraft({ ...draft, gitLogin: e.target.value })}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-2 block font-medium">Мой логин в Jira</span>
                <Input
                  aria-label="Мой логин Jira"
                  value={draft.jiraLogin}
                  onChange={(e) => setDraft({ ...draft, jiraLogin: e.target.value })}
                />
              </label>
              <p className="text-sm leading-relaxed text-muted-foreground">
                PR считается моим, когда я автор или назначенный ревьюер. Мои задачи Jira
                определяются по исполнителю.
              </p>
            </div>
          </Panel>
        </div>
        <Panel
          title="Команда"
          detail={`${draft.team.length}`}
          action={
            <Button
              variant="outline"
              onClick={() =>
                setDraft({
                  ...draft,
                  team: [
                    ...draft.team,
                    {
                      id: SecureRandom.uuidV4Unsafe(),
                      name: "",
                      gitLogin: "",
                      jiraLogin: "",
                      role: "",
                    },
                  ],
                })
              }
            >
              <Plus />
              Добавить участника
            </Button>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Имя</th>
                  <th className="px-2 py-3 font-medium">Git login</th>
                  <th className="px-2 py-3 font-medium">Jira login</th>
                  <th className="px-2 py-3 font-medium">Роль</th>
                  <th className="px-5 py-3">
                    <span className="sr-only">Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {draft.team.map((person, index) => (
                  <tr key={person.id}>
                    {(["name", "gitLogin", "jiraLogin", "role"] as const).map((key) => (
                      <td
                        key={key}
                        className={key === "name" ? "min-w-52 px-5 py-3" : "min-w-36 px-2 py-3"}
                      >
                        <Input
                          aria-label={`${{ name: "Имя", gitLogin: "Git", jiraLogin: "Jira", role: "Роль" }[key]} участника ${index + 1}`}
                          value={person[key]}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              team: draft.team.map((p) =>
                                p.id === person.id ? { ...p, [key]: e.target.value } : p,
                              ),
                            })
                          }
                        />
                      </td>
                    ))}
                    <td className="px-5 py-3">
                      <Button
                        variant="ghost-destructive"
                        size="icon-sm"
                        aria-label={`Удалить участника ${person.name || index + 1}`}
                        onClick={() =>
                          setDraft({ ...draft, team: draft.team.filter((p) => p.id !== person.id) })
                        }
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!draft.team.length && <EmptyState>Участников пока нет.</EmptyState>}
        </Panel>
        <div className="flex justify-end">
          <Button onClick={save}>
            <Save />
            Сохранить настройки
          </Button>
        </div>
      </div>
    </>
  );
}
