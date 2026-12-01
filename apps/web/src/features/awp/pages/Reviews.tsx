/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { useLocation } from "@tanstack/react-router";
import { FileCode2, Play, Plus, ShieldCheck, MessageSquare, Check, Search } from "lucide-react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { PullRequest, ReviewFinding } from "../domain";
import { ageDays } from "../mapping";
import { useAwpStore } from "../store";
import { AwpLink, EmptyState, ExternalLink, PageTitle, Panel } from "../ui";
import { CiStatus } from "./Dashboard";

const findingBody = (finding: ReviewFinding) =>
  `${finding.title}\n\n${finding.body}\n\n${finding.suggestion}`;
export function Reviews() {
  const prs = useAwpStore((s) => s.snapshot?.pullRequests);
  const provider = useAwpStore((s) => s.settings.provider);
  const search = useLocation({ select: (l) => l.searchStr });
  const requested = new URLSearchParams(search).get("pr");
  const [query, setQuery] = useState("");
  const selected = requested
    ? prs?.find((p) => p.id === requested)
    : (prs?.find((p) => p.state === "open") ?? prs?.[0]);
  const visible =
    prs?.filter((p) =>
      `${p.title} ${p.repository} ${p.number}`.toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  return (
    <>
      <PageTitle
        title="Reviews"
        subtitle="Контекст изменения, проверка кода и обратная связь в одном месте."
      />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <Panel title="Pull requests" detail={`${prs?.length ?? 0}`}>
          <div className="relative border-b border-border p-3">
            <Input
              aria-label="Поиск в Reviews"
              placeholder="Найти PR…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Search className="pointer-events-none absolute right-5 top-5 size-3.5 text-muted-foreground" />
          </div>
          <div className="max-h-150 overflow-y-auto divide-y divide-border">
            {visible.map((pr) => (
              <AwpLink
                key={pr.id}
                to={`/reviews?pr=${pr.id}`}
                className={`block border-l-2 px-4 py-3 hover:bg-muted/50 ${selected?.id === pr.id ? "border-l-primary bg-primary/5" : "border-l-transparent"}`}
              >
                <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
                  <span>
                    #{pr.number} · {pr.repository.split("/").at(-1)}
                  </span>
                  <span>{ageDays(pr.createdAt)} дн.</span>
                </div>
                <p className="text-sm font-medium leading-relaxed">{pr.title}</p>
                <div className="mt-2 flex items-center justify-between">
                  <CiStatus pr={pr} />
                  <span className="text-xs text-muted-foreground">
                    {pr.state === "open" ? pr.author : pr.state}
                  </span>
                </div>
              </AwpLink>
            ))}
            {!visible.length && <EmptyState>Нет PR по этому запросу.</EmptyState>}
          </div>
        </Panel>
        {selected ? (
          <ReviewDetail key={`${provider}:${selected.id}:${selected.headSha}`} pr={selected} />
        ) : (
          <Panel title="Обзор изменения">
            <EmptyState>
              {requested
                ? "PR отсутствует в текущей области. Выберите другой в списке."
                : "Обновите данные и выберите pull request."}
            </EmptyState>
          </Panel>
        )}
      </div>
    </>
  );
}
function ReviewDetail({ pr }: { pr: PullRequest }) {
  const state = useAwpStore((s) => s);
  const [filePath, setFilePath] = useState(pr.files[0]?.path ?? "");
  const [inline, setInline] = useState<{ file: string; line: number; side: "RIGHT" } | null>(null);
  const [body, setBody] = useState("");
  const file = pr.files.find((f) => f.path === filePath);
  const source = state.settings.provider === "mock" ? "mock" : "google";
  const report = state.reports.find(
    (r) => r.prId === pr.id && r.headSha === pr.headSha && r.source === source,
  );
  const receipts = state.receipts.filter(
    (r) => r.prId === pr.id && r.headSha === pr.headSha && r.source === state.settings.provider,
  );
  const busy = Boolean(state.operation || state.loading);
  const readOnly = state.settings.provider === "mcp";
  const disabled = busy || Boolean(state.publication) || pr.state !== "open";
  const inlineDisabled = disabled || readOnly;
  async function sendComment() {
    if (await state.comment({ prId: pr.id, headSha: pr.headSha, body: body.trim(), inline })) {
      setBody("");
      setInline(null);
    }
  }
  return (
    <div className="min-w-0 space-y-5">
      {readOnly && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground"
        >
          Google Review готовит отчёт без публикации. Решения и общие комментарии отправляются
          только после отдельного подтверждения. Inline пока доступен только в Mock.
        </p>
      )}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <PullRequestGlyph.pullRequest className="size-4" />
          <ExternalLink href={pr.url}>
            {pr.repository} #{pr.number}
          </ExternalLink>
          <Badge variant={pr.state === "open" ? "success" : "secondary"}>{pr.state}</Badge>
          <Badge variant={pr.reviewState === "approved" ? "success" : "outline"}>
            {pr.reviewState === "approved"
              ? "Approved"
              : pr.reviewState === "changes_requested"
                ? "Changes requested"
                : "Ожидает ревью"}
          </Badge>
        </div>
        <h2 className="text-xl font-semibold tracking-tight">{pr.title}</h2>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          <span>
            {pr.author} · {ageDays(pr.createdAt)} дн.
          </span>
          <CiStatus pr={pr} />
          <span className="font-mono text-xs">HEAD {pr.headSha.slice(0, 8)}</span>
          <span className="font-mono text-xs">
            <span className="text-success-foreground">+{pr.additions}</span>{" "}
            <span className="text-destructive-foreground">−{pr.deletions}</span>
          </span>
        </div>
        <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
          {pr.description}
        </p>
      </section>
      <Panel title="Изменённые файлы" detail={`${pr.files.length}`}>
        <div
          className="flex flex-wrap gap-1 border-b border-border p-3"
          role="tablist"
          aria-label="Файлы PR"
        >
          {pr.files.map((f) => (
            <button
              key={f.path}
              type="button"
              role="tab"
              aria-selected={filePath === f.path}
              onClick={() => setFilePath(f.path)}
              className={`flex max-w-full items-center gap-2 rounded-md px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${filePath === f.path ? "bg-accent font-medium" : "text-muted-foreground hover:bg-muted"}`}
            >
              <FileCode2 className="size-3.5 shrink-0" />
              <span className="truncate">{f.path}</span>
              <span className="text-success-foreground">+{f.additions}</span>
              <span className="text-destructive-foreground">−{f.deletions}</span>
            </button>
          ))}
        </div>
        {file ? (
          <div className="overflow-x-auto py-3" role="tabpanel" aria-label={file.path}>
            <p className="mb-3 px-5 text-xs text-muted-foreground">
              {readOnly
                ? "Дифф из источника. Google Review отдельно проверяет версию PR перед отчётом."
                : "Сокращённый мок-дифф. Нажмите «+» у строки новой версии для inline-комментария."}
            </p>
            <table className="w-full font-mono text-xs">
              <tbody>
                {file.lines.map((line) => (
                  <tr
                    key={`${file.path}:${line.kind}:${line.oldLine}:${line.newLine}`}
                    className={
                      line.kind === "added"
                        ? "bg-success/8"
                        : line.kind === "removed"
                          ? "bg-destructive/8"
                          : ""
                    }
                  >
                    <td className="w-8 px-2">
                      {line.newLine !== null && line.kind !== "removed" && (
                        <Button
                          variant="ghost"
                          size="icon-micro"
                          aria-label={`Комментарий к ${file.path}:${line.newLine}`}
                          disabled={inlineDisabled}
                          onClick={() =>
                            setInline({ file: file.path, line: line.newLine!, side: "RIGHT" })
                          }
                        >
                          <Plus />
                        </Button>
                      )}
                    </td>
                    <td className="w-10 select-none px-2 py-1.5 text-right text-muted-foreground">
                      {line.oldLine ?? ""}
                    </td>
                    <td className="w-10 select-none px-2 text-right text-muted-foreground">
                      {line.newLine ?? ""}
                    </td>
                    <td className="w-5 px-1 text-muted-foreground">
                      {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                    </td>
                    <td className="whitespace-pre px-3 pr-5">{line.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState>Дифф отсутствует.</EmptyState>
        )}
      </Panel>
      <Panel
        title="Code Review"
        action={
          <div className="flex flex-wrap gap-2">
            {state.operation === "Code Review" && (
              <Button variant="outline" onClick={state.cancelReview}>
                Отменить проверку
              </Button>
            )}
            <Button onClick={() => void state.runReview(pr)} disabled={busy || pr.state !== "open"}>
              <Play />
              {state.operation === "Code Review"
                ? "Проверяем…"
                : report
                  ? "Повторить Code Review"
                  : "Запустить Code Review"}
            </Button>
          </div>
        }
      >
        {report ? (
          <div className="space-y-5 p-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="size-4" />
              <Badge variant="info">
                {report.source === "mock" ? "Демонстрационный отчёт" : "Google Code Review"}
              </Badge>
              {report.reportId && (
                <ExternalLink href={`/api/awp/reports/${report.reportId}`}>
                  Полный HTML-отчёт
                </ExternalLink>
              )}
              <span>{new Date(report.generatedAt).toLocaleString("ru-RU")}</span>
            </div>
            {report.complete === false && (
              <p role="alert" className="text-sm text-warning-foreground">
                Проверка неполная. Отсутствие замечаний не подтверждает готовность PR.
              </p>
            )}
            {report.limitations && report.limitations.length > 0 && (
              <ul className="list-inside list-disc text-sm text-muted-foreground">
                {report.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {report.notes && report.notes.length > 0 && (
              <Panel title="Общие замечания">
                <ul className="space-y-3 p-5 text-sm">
                  {report.notes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Panel>
            )}
            <dl className="grid gap-4 text-sm">
              {[
                ["Что делается", report.what],
                ["Зачем", report.why],
                ["Как исправляется", report.how],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="mb-1 font-medium">{label}</dt>
                  <dd className="leading-relaxed text-muted-foreground">{value}</dd>
                </div>
              ))}
            </dl>
            <div>
              <h3 className="mb-2 text-sm font-medium">Блокеры</h3>
              {report.blockers.length ? (
                <ul className="list-inside list-disc text-sm text-destructive-foreground">
                  {report.blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Блокеров не выявлено в пределах проверки.
                </p>
              )}
            </div>
            <div className="space-y-3">
              {report.findings.map((finding) => {
                const sent = receipts.some(
                  (r) =>
                    r.kind === "comment" &&
                    r.inline?.file === finding.file &&
                    r.inline.line === finding.line &&
                    r.body === findingBody(finding),
                );
                return (
                  <article key={finding.id} className="rounded-lg border border-border p-4">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Badge
                        variant={finding.severity === "blocker" ? "error" : "warning"}
                        size="lg"
                      >
                        {finding.severity}
                      </Badge>
                      <span className="break-all font-mono text-xs text-muted-foreground">
                        {finding.file}:{finding.line}
                      </span>
                    </div>
                    <h4 className="text-sm font-medium">{finding.title}</h4>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {finding.body}
                    </p>
                    <p className="mt-2 text-sm leading-relaxed">{finding.suggestion}</p>
                    <div className="mt-4">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={inlineDisabled || sent}
                        onClick={() =>
                          void state.comment({
                            prId: pr.id,
                            headSha: pr.headSha,
                            body: findingBody(finding),
                            inline: { file: finding.file, line: finding.line, side: "RIGHT" },
                          })
                        }
                      >
                        {sent ? <Check /> : <MessageSquare />}
                        {sent ? "Комментарий добавлен" : "Принять и добавить inline"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ) : (
          <EmptyState>
            {readOnly
              ? "Запустите Google Review для текущего HEAD. Нужна серверная настройка workflow и MCP чтения; результат не публикуется в PR."
              : "Запустите проверку, чтобы увидеть отчёт и замечания по строкам. Mock-результат не является реальным ревью кода."}
          </EmptyState>
        )}
      </Panel>
      <AlertDialog.Root
        open={Boolean(state.publication)}
        onOpenChange={(open) => {
          if (!open) state.cancelPublication();
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
          <AlertDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <AlertDialog.Popup className="relative max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-6 text-foreground shadow-xl">
              <AlertDialog.Title className="text-lg font-semibold">
                Подтвердить публикацию
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
                Это действие изменит PR во внешнем GitHub. Проверьте адрес, учетную запись и
                окончательный текст.
              </AlertDialog.Description>
              {state.publication && (
                <div className="my-4 space-y-3 break-all text-sm">
                  <ExternalLink href={state.publication.url}>{state.publication.url}</ExternalLink>
                  <p>
                    {state.publication.input.kind} · {state.publication.actor}
                  </p>
                  <p className="font-mono text-xs">HEAD {state.publication.input.headSha}</p>
                  <p className="font-mono text-xs">BASE {state.publication.baseSha}</p>
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3">
                    {state.publication.input.body}
                  </pre>
                </div>
              )}
              {state.error && (
                <p role="alert" className="my-3 text-sm text-destructive">
                  {state.error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={busy} onClick={state.cancelPublication}>
                  Отмена
                </Button>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    if (await state.confirmPublication()) {
                      setBody("");
                      setInline(null);
                    }
                  }}
                >
                  {busy ? "Ожидаем квитанцию…" : "Подтвердить и отправить"}
                </Button>
              </div>
            </AlertDialog.Popup>
          </AlertDialog.Viewport>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      <Panel title="Решение и комментарии">
        <div className="p-5">
          <p className="mb-3 text-sm text-muted-foreground">
            {state.settings.provider === "mock"
              ? "Действия сохраняются локально. PR во внешнем Git-хостинге не изменяется."
              : "Сначала подготовьте действие, проверьте текст и SHA, затем подтвердите отправку в GitHub."}
          </p>
          {pr.state !== "open" && (
            <p className="mb-3 text-sm text-warning-foreground">
              PR в состоянии {pr.state}; отправка ревью недоступна.
            </p>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {inline ? (
              <>
                <Badge variant="info" size="lg">
                  Inline
                </Badge>
                <span className="break-all font-mono text-xs">
                  {inline.file}:{inline.line}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setInline(null)}>
                  Отменить inline
                </Button>
              </>
            ) : (
              <span className="font-medium">Общий комментарий / причина запроса изменений</span>
            )}
          </div>
          <Textarea
            aria-label="Текст комментария"
            placeholder="Контекст, замечание или причина Request changes…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={disabled}
            rows={3}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={disabled || !body.trim()}
              onClick={() => void sendComment()}
            >
              <MessageSquare />
              {inline ? "Добавить inline" : "Добавить комментарий"}
            </Button>
            <Button
              disabled={disabled}
              onClick={() => void state.decide(pr, "approve", body.trim())}
            >
              <Check />
              Approve
            </Button>
            <Button
              variant="destructive-outline"
              disabled={disabled || !body.trim()}
              onClick={() => void state.decide(pr, "request_changes", body.trim())}
            >
              Request changes
            </Button>
          </div>
        </div>
        {receipts.length > 0 && (
          <div className="space-y-3 border-t border-border p-5">
            <h3 className="text-sm font-medium">История действий · {receipts.length}</h3>
            {receipts.toReversed().map((r) => (
              <div key={r.id} className="rounded-lg bg-muted/40 p-3 text-sm">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.kind}
                    {r.inline ? ` · ${r.inline.file}:${r.inline.line}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(r.createdAt).toLocaleString("ru-RU")} · {r.source}
                  </span>
                </div>
                {r.url && <ExternalLink href={r.url}>Открыть в GitHub</ExternalLink>}
                {r.body && <p className="whitespace-pre-line text-muted-foreground">{r.body}</p>}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
