// @effect-diagnostics nodeBuiltinImport:off - Vite owns this Node adapter; journal durability requires native file handles, fsync and O_NOFOLLOW.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { StorageCall } from "@t3tools/contracts/awp";
import type { Plugin, ViteDevServer, PreviewServer } from "vite-plus";
import { FileAwpStorage } from "./fileStorage";

const decodeCall = Schema.decodeUnknownSync(StorageCall);
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const hosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY = 1024 * 1024;
function body(request: NodeHttp.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let overflow = false;
    request.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY) {
        if (!overflow) reject(new Error("AWP request exceeds 1 MiB"));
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
export function storageMiddleware(storage: FileAwpStorage) {
  const token = NodeCrypto.randomBytes(32).toString("hex");
  return (
    request: NodeHttp.IncomingMessage,
    response: NodeHttp.ServerResponse,
    next: () => void,
  ) => {
    const path = request.url?.split("?")[0];
    if (path !== "/api/awp/session" && path !== "/api/awp/storage") return next();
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
    if (path === "/api/awp/session") {
      if (request.method !== "GET" || request.headers["x-awp-client"] !== "1")
        return reply(403, { error: "Invalid AWP session request" });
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
      const input = decodeCall(JSON.parse(await body(request)) as unknown);
      controller.signal.throwIfAborted();
      switch (input.method) {
        case "initialize":
          return storage.initialize();
        case "listEvents":
          return storage.listEvents(input.scope);
        case "listReviews":
          return storage.listReviews(input.scope);
        case "mutate":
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
              error:
                cause instanceof Error && cause.message.startsWith("AWP ")
                  ? cause.message
                  : "AWP storage request failed",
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
  const storage = new FileAwpStorage(directory);
  const middleware = storageMiddleware(storage);
  function configure(server: ViteDevServer | PreviewServer) {
    server.middlewares.use(middleware);
    server.httpServer?.once("close", () => {
      void storage.close();
    });
  }
  return {
    name: "workdesk-awp-storage",
    configureServer: configure,
    configurePreviewServer: configure,
    closeBundle: () => storage.close(),
  };
}
