// @effect-diagnostics nodeBuiltinImport:off - Vite owns this Node adapter; journal durability requires native file handles, fsync and O_NOFOLLOW.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { AgentReadCall, AgentReadMethod, ProviderError } from "@t3tools/contracts/awpData";
import { GigacodeAgent } from "./gigacodeAgent";
import { PublicationCall } from "@t3tools/contracts/awpData";
import { Publications } from "./publications";
import { ReviewCall } from "@t3tools/contracts/awpData";
import { GoogleReview } from "./googleReview";
import { ReviewReports } from "./reviewReports";
import { StorageCall } from "@t3tools/contracts/awp";
import type { Plugin, ViteDevServer, PreviewServer } from "vite-plus";
import { FileAwpStorage } from "./fileStorage";
import { H2Projection } from "./h2Projection";

const decodePublicationCall = Schema.decodeUnknownSync(PublicationCall);
const isProviderError = Schema.is(ProviderError);
const isAgentReadMethod = Schema.is(AgentReadMethod);
const decodeMethod = Schema.decodeUnknownSync(Schema.Struct({ method: Schema.String }));
const decodeAgentCall = Schema.decodeUnknownSync(AgentReadCall);
const decodeReviewCall = Schema.decodeUnknownSync(ReviewCall);
const decodeCall = Schema.decodeUnknownSync(StorageCall);
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const hosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY = 1024 * 1024;
function body(request: NodeHttp.IncomingMessage, limit = MAX_BODY): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let overflow = false;
    request.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limit) {
        if (!overflow)
          reject(
            new Error(
              `AWP request exceeds ${limit / 1024 / 1024} MiB; choose a smaller history interval`,
            ),
          );
        overflow = true;
      } else if (!overflow) chunks.push(chunk);
    });
    request.on("end", () => {
      if (!overflow) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
    request.on("aborted", () => reject(new Error("AWP request aborted")));
  });
}
export function storageMiddleware(
  storage: FileAwpStorage,
  agent?: GigacodeAgent,
  review?: GoogleReview,
  publications?: Publications,
) {
  const token = NodeCrypto.randomBytes(32).toString("hex");
  return (
    request: NodeHttp.IncomingMessage,
    response: NodeHttp.ServerResponse,
    next: () => void,
  ) => {
    const path = request.url?.split("?")[0];
    const reportId = path?.startsWith("/api/awp/reports/")
      ? path.slice("/api/awp/reports/".length)
      : null;
    if (
      ![
        "/api/awp/session",
        "/api/awp/storage",
        "/api/awp/agent",
        "/api/awp/agent-status",
        "/api/awp/review",
        "/api/awp/publications",
      ].includes(path ?? "") &&
      reportId === null
    )
      return next();
    const reply = (status: number, value: unknown) => {
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      response.end(JSON.stringify(value));
    };
    let origin: URL;
    try {
      origin = new URL(`http://${request.headers.host}`);
    } catch {
      return reply(403, { error: "Invalid AWP host" });
    }
    const fetchSite = request.headers["sec-fetch-site"];
    if (
      !loopback.has(request.socket.remoteAddress ?? "") ||
      !hosts.has(origin.hostname) ||
      Number(origin.port) !== request.socket.localPort ||
      (request.headers.origin !== undefined && request.headers.origin !== origin.origin) ||
      (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none")
    ) {
      return reply(403, { error: "AWP storage is available only to the local same-origin client" });
    }
    if (reportId !== null) {
      if (
        request.method !== "GET" ||
        !request.headers.cookie
          ?.split(";")
          .some((part) => part.trim() === `awp_report_session=${token}`)
      )
        return reply(401, { error: "AWP report session expired" });
      if (!review) return reply(404, { error: "AWP report unavailable" });
      void review.reports.read(reportId).then(
        (html) => {
          response.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
            "content-security-policy":
              "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox",
          });
          response.end(html);
        },
        () => reply(404, { error: "AWP report unavailable" }),
      );
      return;
    }
    if (path === "/api/awp/session") {
      if (request.method !== "GET" || request.headers["x-awp-client"] !== "1")
        return reply(403, { error: "Invalid AWP session request" });
      response.setHeader(
        "set-cookie",
        `awp_report_session=${token}; HttpOnly; SameSite=Strict; Path=/api/awp/reports`,
      );
      return reply(200, { token });
    }
    if (
      request.method !== "POST" ||
      request.headers["content-type"]?.split(";")[0] !== "application/json"
    )
      return reply(400, { error: "Use JSON POST for AWP storage" });
    if (request.headers["x-awp-token"] !== token)
      return reply(401, { error: "AWP session expired" });
    const controller = new AbortController();
    const cancel = () => {
      if (!response.writableEnded) controller.abort();
    };
    response.once("close", cancel);
    void (async () => {
      const raw: unknown = JSON.parse(
        await body(request, path === "/api/awp/storage" ? 16 * MAX_BODY : MAX_BODY),
      );
      controller.signal.throwIfAborted();
      if (path === "/api/awp/publications") {
        if (!publications)
          throw new ProviderError({ code: "NOT_CONFIGURED", message: "Публикация не настроена." });
        const call = decodePublicationCall(raw);
        return call.method === "prepare"
          ? publications.prepare(call.context, call.input, controller.signal)
          : publications.confirm(call.token, controller.signal);
      }
      if (path === "/api/awp/review") {
        if (!review)
          throw new ProviderError({
            code: "NOT_CONFIGURED",
            message: "Google Review не настроен на сервере.",
          });
        const call = decodeReviewCall(raw);
        return review.run(call.context, call.input, controller.signal);
      }
      if (path === "/api/awp/agent-status")
        return agent
          ? agent.status()
          : {
              schemaVersion: 1,
              state: "not_configured",
              version: null,
              readOnly: true,
              message: "GigaCode не настроен на сервере.",
            };
      if (path === "/api/awp/agent") {
        if (!agent)
          throw new ProviderError({
            code: "CLI_NOT_CONFIGURED",
            message: "GigaCode не настроен на сервере.",
          });
        if (!isAgentReadMethod(decodeMethod(raw).method))
          throw new ProviderError({
            code: "READ_ONLY",
            message: "Транспорт GigaCode принимает только методы чтения Git/Jira.",
          });
        let call: AgentReadCall;
        try {
          call = decodeAgentCall(raw);
        } catch {
          throw new ProviderError({
            code: "INVALID_RESPONSE",
            message: "Проверьте настройки области Git/Jira для чтения.",
          });
        }
        return agent.execute(call, controller.signal);
      }
      const input = decodeCall(raw);
      switch (input.method) {
        case "listPublications":
          return storage.listPublications(input.scope);
        case "initialize":
          return storage.initialize();
        case "listEvents":
          return storage.listEvents(input.scope);
        case "listBackfills":
          return storage.listBackfills(input.scope);
        case "listDailySnapshots":
          return storage.listDailySnapshots(input.scope);
        case "listReviews":
          return storage.listReviews(input.scope);
        case "mutate":
          if (input.mutation.command.type === "savePublication")
            throw new ProviderError({
              code: "INVALID_ACTION",
              message: "Журнал публикации доступен только серверному адаптеру.",
            });
          await storage.mutate(input.mutation, controller.signal);
          return null;
      }
    })()
      .then(
        (data) => {
          if (!response.destroyed) reply(200, { schemaVersion: 1, data });
        },
        (cause: unknown) => {
          if (!response.destroyed)
            reply(503, {
              code: isProviderError(cause) ? cause.code : undefined,
              error: isProviderError(cause)
                ? cause.message
                : cause instanceof Error && cause.message.startsWith("AWP ")
                  ? cause.message
                  : "Не удалось выполнить запрос к локальному серверу AWP.",
            });
        },
      )
      .finally(() => response.removeListener("close", cancel));
  };
}
export function awpStoragePlugin(): Plugin {
  const workspace = NodePath.resolve(import.meta.dirname, "../../../..");
  const directory = NodePath.resolve(
    process.env.AWP_DATA_DIR ?? NodePath.join(NodeOS.homedir(), ".workdesk", "awp"),
  );
  const relative = NodePath.relative(workspace, directory);
  if (
    relative === "" ||
    (!relative.startsWith(".." + NodePath.sep) && !NodePath.isAbsolute(relative))
  )
    throw new Error("AWP_DATA_DIR must be outside the repository");
  const storage = new FileAwpStorage(directory, new H2Projection());
  const agent = new GigacodeAgent({
    configPath: process.env.AWP_GIGACODE_CONFIG,
    directory: NodePath.join(directory, "gigacode-runs"),
  });
  const review = new GoogleReview(
    agent,
    storage,
    new ReviewReports(NodePath.join(directory, "reports")),
  );
  const middleware = storageMiddleware(storage, agent, review, new Publications(storage));
  let enabled = true;
  async function configure(server: ViteDevServer | PreviewServer) {
    if (!enabled) return;
    await storage.initialize();
    server.middlewares.use(middleware);
    server.httpServer?.once("close", () => {
      void storage.close();
    });
  }
  return {
    name: "workdesk-awp-storage",
    configResolved(config) {
      enabled = config.mode !== "test";
    },
    configureServer: configure,
    configurePreviewServer: configure,
    closeBundle: () => storage.close(),
    closePreviewServer: () => storage.close(),
  };
}
