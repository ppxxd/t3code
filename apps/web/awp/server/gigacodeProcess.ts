// @effect-diagnostics nodeBuiltinImport:off - Vite owns this awaited subprocess adapter and its POSIX process-group cleanup.
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ProviderError } from "@t3tools/contracts/awpData";

export interface ProcessInput {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin: string;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly signal?: AbortSignal | undefined;
}
export function runGigacodeProcess(input: ProcessInput): Promise<string> {
  input.signal?.throwIfAborted();
  const platform = Effect.runSync(HostProcess.Platform);
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(input.executable, [...input.args], {
      cwd: input.cwd,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      detached: platform !== "win32",
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let stderrBytes = 0;
    let failure: unknown;
    let force: ReturnType<typeof setTimeout> | undefined;
    const kill = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        if (platform !== "win32") process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        /* The captured child process group may already have exited. */
      }
    };
    const stop = (cause: unknown) => {
      if (failure) return;
      failure = cause;
      kill("SIGTERM");
      force = setTimeout(() => kill("SIGKILL"), 750);
      force.unref();
    };
    const abort = () => stop(input.signal?.reason ?? new Error("Aborted"));
    const exit = () => kill("SIGKILL");
    process.once("exit", exit);
    input.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(
      () =>
        stop(
          new ProviderError({
            code: "CLI_TIMEOUT",
            message:
              "GigaCode не завершил чтение за отведённое время. Предыдущие данные сохранены.",
          }),
        ),
      input.timeoutMs,
    );
    timer.unref();
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > input.maxBytes)
        stop(
          new ProviderError({
            code: "CLI_RESPONSE_LIMIT",
            message: "Ответ GigaCode превысил допустимый размер. Сузьте область данных.",
          }),
        );
      else if (!failure) chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > 64 * 1024)
        stop(
          new ProviderError({
            code: "CLI_RESPONSE_LIMIT",
            message: "Диагностика GigaCode превысила допустимый размер.",
          }),
        );
    });
    child.on("error", () =>
      stop(
        new ProviderError({
          code: "CLI_UNAVAILABLE",
          message: "Не удалось запустить GigaCode CLI на сервере.",
        }),
      ),
    );
    child.stdin.on("error", () =>
      stop(
        new ProviderError({
          code: "CLI_FAILURE",
          message: "GigaCode не принял запрос через stdin.",
        }),
      ),
    );
    child.once("exit", () => kill("SIGKILL"));
    child.once("close", (code) => {
      clearTimeout(timer);
      if (force) clearTimeout(force);
      input.signal?.removeEventListener("abort", abort);
      process.removeListener("exit", exit);
      if (failure) reject(failure);
      else if (code !== 0)
        reject(
          new ProviderError({
            code: "CLI_FAILURE",
            message:
              "GigaCode завершил чтение с ошибкой. Проверьте его авторизацию и MCP на сервере.",
          }),
        );
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    if (input.signal?.aborted) abort();
    if (!failure) child.stdin.end(input.stdin);
    else child.stdin.end();
  });
}
