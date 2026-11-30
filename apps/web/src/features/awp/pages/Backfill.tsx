/* oxlint-disable t3code/no-untranslated-copy -- Standalone AWP is Russian-only and does not mount the upstream GT provider. */
import { useState } from "react";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";
import { useAwpStore } from "../store";
import { Panel } from "../ui";

export function Backfill() {
  const state = useAwpStore((s) => s);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const start = Date.parse(from + "T00:00:00Z"),
    end = Date.parse(to + "T00:00:00Z");
  const valid =
    Number.isFinite(start) && Number.isFinite(end) && start < end && end - start <= 31 * 86_400_000;
  const running = state.operation === "Восстановление истории" || state.backfillLoading;
  const disabled = state.loading || Boolean(state.operation) || state.historyLoading;
  const imported = state.events.filter((e) => e.evidence).length;
  return (
    <Panel title="Восстановить пропущенный период" detail={`${imported} переходов из источников`}>
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">
          После Refresh автоматически проверяются пропуски за последние 30 завершённых дней UTC.
          Более ранний период можно загрузить здесь, до 31 дня за запрос. Конечная дата не
          включается. Снимки релизов задним числом не создаются.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-40 flex-1 space-y-1 text-sm">
            С даты (UTC)
            <Input
              nativeInput
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              disabled={disabled}
            />
          </label>
          <label className="min-w-40 flex-1 space-y-1 text-sm">
            До даты (UTC, не включая)
            <Input
              nativeInput
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              disabled={disabled}
            />
          </label>
          <Button
            disabled={disabled || !valid}
            onClick={() =>
              void state.backfill({
                from: new Date(start).toISOString(),
                to: new Date(end).toISOString(),
              })
            }
          >
            Восстановить историю
          </Button>
          {running && (
            <Button variant="outline" onClick={state.cancelBackfill}>
              Отменить восстановление
            </Button>
          )}
        </div>
        {from && to && !valid && (
          <p className="text-sm text-destructive-foreground">Выберите период от 1 до 31 дня.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Завершённых периодов: {state.backfillHistory.length}. Повторные и пересекающиеся загрузки
          не дублируют переходы источника. Наблюдения Refresh хранятся отдельно: они могут описывать
          тот же переход с временем наблюдения.
        </p>
        {state.backfillHistory.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {state.backfillHistory.slice(-5).map((r) => (
              <li key={JSON.stringify([r.from, r.to])}>
                {r.from.slice(0, 10)} → {r.to.slice(0, 10)} (не включая): {r.eventCount} переходов
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
