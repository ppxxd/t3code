/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { useRouter } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";
import { Badge } from "~/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "~/components/ui/select";
import { cn } from "~/lib/cn";
import type { IssueStatus, JiraIssue } from "./domain";
import { priorityLabels, statusLabels } from "./mapping";

export function AwpLink({
  to,
  children,
  className,
}: {
  to: string;
  children: ReactNode;
  className?: string;
}) {
  const router = useRouter();
  return (
    <a
      href={to}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        router.history.push(to);
      }}
      className={cn(
        "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        className,
      )}
    >
      {children}
    </a>
  );
}
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-sm text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {children}
    </a>
  );
}
export function Panel({
  title,
  detail,
  action,
  children,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-baseline gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          {detail && <span className="text-sm text-muted-foreground">{detail}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
export function PageTitle({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="px-6 py-10 text-center text-sm text-muted-foreground">{children}</div>;
}
export function Metric({
  label,
  value,
  detail,
  icon,
  to,
}: {
  label: string;
  value: ReactNode;
  detail: string;
  icon?: ReactNode;
  to?: string;
}) {
  const content = (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        {label}
        {icon}
      </div>
      <div className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{value}</div>
      <p className="mt-2 text-sm text-muted-foreground">{detail}</p>
    </div>
  );
  return to ? (
    <AwpLink to={to} className="hover:bg-accent">
      {content}
    </AwpLink>
  ) : (
    content
  );
}
export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}
export function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs font-semibold text-muted-foreground"
    >
      {name
        .split(/\s+/)
        .map((s) => s[0])
        .slice(0, 2)
        .join("")}
    </span>
  );
}
function StatusBadge({ status }: { status: IssueStatus }) {
  return (
    <Badge
      size="lg"
      variant={
        status === "done"
          ? "success"
          : status === "blocked"
            ? "error"
            : status === "in_progress"
              ? "info"
              : "secondary"
      }
    >
      {statusLabels[status]}
    </Badge>
  );
}
export function SelectControl({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  options: readonly { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div className="min-w-36">
      <Select
        value={value}
        onValueChange={(v) => {
          if (v !== null) onChange(v);
        }}
        items={options}
      >
        <SelectTrigger id={id} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
export function IssueTable({
  issues,
  compact = false,
}: {
  issues: readonly JiraIssue[];
  compact?: boolean;
}) {
  if (!issues.length) return <EmptyState>В выбранной области задач нет.</EmptyState>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/30 text-xs text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Задача</th>
            <th className="px-3 py-3 font-medium">Статус</th>
            {!compact && (
              <>
                <th className="px-3 py-3 font-medium">Приоритет</th>
                <th className="px-5 py-3 font-medium">Fix version</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {issues.map((issue) => (
            <tr key={issue.id} className="hover:bg-muted/30">
              <td className="min-w-60 px-5 py-3">
                <div className="mb-1 text-xs">
                  <ExternalLink href={issue.url}>{issue.key}</ExternalLink>
                </div>
                <div>{issue.title}</div>
              </td>
              <td className="whitespace-nowrap px-3 py-3">
                <StatusBadge status={issue.status} />
              </td>
              {!compact && (
                <>
                  <td className="px-3 py-3">
                    <span
                      className={
                        issue.priority === "critical"
                          ? "text-destructive-foreground"
                          : "text-muted-foreground"
                      }
                    >
                      {priorityLabels[issue.priority]}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">
                    {issue.fixVersion ?? "Без версии"}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
