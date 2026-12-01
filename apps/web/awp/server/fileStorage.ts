// @effect-diagnostics nodeBuiltinImport:off - Vite owns this Node adapter; journal durability requires native file handles, fsync and O_NOFOLLOW.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import { MemoryAwpStorage } from "@t3tools/shared/awpMemoryStorage";
import {
  type PublicationRecord,
  StorageCommand,
  StorageMutation,
  type AwpStorage,
  type AwpEvent,
  type Observation,
  type ReviewArtifact,
  type DailySnapshot,
  type HistoryImport,
} from "@t3tools/contracts/awp";

import type { HistoryProjection } from "./h2Projection";

const scopesOf = (command: StorageCommand): string[] =>
  command.type === "savePublication"
    ? []
    : command.type === "importHistory"
      ? [command.batch.scope]
      : command.type === "observe" || command.type === "capture"
        ? [command.observation.scope]
        : command.type === "saveReview"
          ? [command.artifact.scope]
          : [...new Set(command.events.map((event) => event.scope))];

const Entry = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  requestId: StorageMutation.fields.requestId,
  commandHash: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  command: Schema.NullOr(StorageCommand),
});
const Frame = Schema.Struct({ entry: Entry, checksum: Schema.String });
const decodeLease = Schema.decodeUnknownSync(
  Schema.Struct({
    pid: Schema.Int.check(Schema.isGreaterThan(0)),
    owner: Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/)),
    host: Schema.String,
  }),
);
const decodeFrame = Schema.decodeUnknownSync(Frame);
const decodeMutation = Schema.decodeUnknownSync(StorageMutation);
const hash = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const missing = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

async function apply(storage: MemoryAwpStorage, command: StorageCommand, signal?: AbortSignal) {
  switch (command.type) {
    case "savePublication":
      return storage.savePublication(command.record);
    case "importHistory":
      return storage.importHistory(command.batch, signal);
    case "capture":
      return storage.capture(command.observation, command.snapshot, signal);
    case "observe":
      return storage.observe(command.observation, signal);
    case "appendEvents":
      return storage.appendEvents(command.events, signal);
    case "saveReview":
      return storage.saveReview(command.artifact, signal);
  }
}

export class FileAwpStorage implements AwpStorage {
  private memory = new MemoryAwpStorage();
  private initialization: Promise<{ schemaVersion: 1; durable: true }> | null = null;
  private tail = Promise.resolve();
  private readonly requests = new Map<string, string>();
  private sequence = 0;
  private file: NodeFSP.FileHandle | null = null;
  private lease: NodeFSP.FileHandle | null = null;
  private failed = false;
  private closed = false;
  private closing: Promise<void> | null = null;
  private readonly journalPath: string;
  private readonly lockPath: string;
  private readonly exit = () => {
    if (this.lease) {
      try {
        NodeFS.unlinkSync(this.lockPath);
      } catch {
        /* A closed lease may already have been released. */
      }
    }
  };
  constructor(
    private readonly directory: string,
    private readonly projection?: HistoryProjection,
  ) {
    this.journalPath = NodePath.join(directory, "journal.jsonl");
    this.lockPath = NodePath.join(directory, ".writer.lock");
  }
  initialize() {
    if (this.failed)
      return Promise.reject(new Error("AWP journal requires restart after an uncertain write"));
    if (this.closed) return Promise.reject(new Error("AWP journal is closed"));
    if (this.initialization) return this.initialization;
    this.initialization = this.open().catch(async (cause: unknown) => {
      await this.release();
      this.initialization = null;
      throw cause;
    });
    return this.initialization;
  }
  private async acquireLease(): Promise<NodeFSP.FileHandle> {
    try {
      return await NodeFSP.open(this.lockPath, "wx", 0o600);
    } catch (cause) {
      if (!(cause instanceof Error && "code" in cause && cause.code === "EEXIST")) throw cause;
    }
    const locked = () =>
      new Error(
        "AWP journal is locked. Stop the other writer; verify its PID before manual recovery.",
      );
    let owner: ReturnType<typeof decodeLease>;
    try {
      const stat = await NodeFSP.lstat(this.lockPath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw locked();
      owner = decodeLease(JSON.parse(await NodeFSP.readFile(this.lockPath, "utf8")) as unknown);
      if (owner.host !== NodeOS.hostname()) throw locked();
      try {
        process.kill(owner.pid, 0);
        throw locked();
      } catch (cause) {
        if (!(cause instanceof Error && "code" in cause && cause.code === "ESRCH")) throw locked();
      }
    } catch {
      throw locked();
    }
    const claim = NodePath.join(this.directory, `.recover-${owner.owner}`);
    // One reaper claims the dead owner's inode. Contenders cannot unlink a newly acquired lease.
    try {
      await NodeFSP.link(this.lockPath, claim);
    } catch {
      throw locked();
    }
    try {
      const [current, claimed] = await Promise.all([
        NodeFSP.lstat(this.lockPath),
        NodeFSP.lstat(claim),
      ]);
      if (current.ino !== claimed.ino || current.dev !== claimed.dev) throw locked();
      await NodeFSP.unlink(this.lockPath);
      return await NodeFSP.open(this.lockPath, "wx", 0o600);
    } finally {
      // A leftover claim names only the dead owner; it must not hide a successfully acquired lease.
      await NodeFSP.unlink(claim).catch(() => {});
    }
  }
  private async open() {
    await NodeFSP.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const info = await NodeFSP.lstat(this.directory);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("AWP data directory must be a real directory");
    this.lease = await this.acquireLease();
    await this.lease.writeFile(
      JSON.stringify({ pid: process.pid, owner: NodeCrypto.randomUUID(), host: NodeOS.hostname() }),
    );
    await this.lease.sync();
    process.once("exit", this.exit);
    let bytes: Buffer;
    try {
      const stat = await NodeFSP.lstat(this.journalPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024 * 1024)
        throw new Error("AWP journal is not a regular file or exceeds the startup limit");
      bytes = await NodeFSP.readFile(this.journalPath);
    } catch (cause) {
      if (!missing(cause)) throw cause;
      bytes = Buffer.alloc(0);
    }
    const complete = bytes.lastIndexOf(10) + 1;
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, complete));
    const restored = new MemoryAwpStorage();
    await restored.initialize();
    const requests = new Map<string, string>();
    let sequence = 0;
    const scopes = new Set<string>();
    for (const line of content.split("\n").filter(Boolean)) {
      try {
        const frame = decodeFrame(JSON.parse(line) as unknown);
        if (
          frame.checksum !== hash(frame.entry) ||
          frame.entry.sequence !== sequence + 1 ||
          requests.has(frame.entry.requestId)
        )
          throw new Error("Invalid sequence, checksum or duplicate request");
        if (frame.entry.command) {
          await apply(restored, frame.entry.command);
          for (const scope of scopesOf(frame.entry.command)) scopes.add(scope);
        }
        requests.set(frame.entry.requestId, frame.entry.commandHash);
        sequence++;
      } catch {
        throw new Error(`AWP journal is invalid at record ${sequence + 1}; source file preserved`);
      }
    }
    await this.projection?.initialize();
    for (const scope of scopes) await this.project(restored, scope);
    if (complete !== bytes.length) {
      await NodeFSP.writeFile(
        NodePath.join(this.directory, `torn-${NodeCrypto.randomUUID()}.bin`),
        bytes.subarray(complete),
        { flag: "wx", mode: 0o600, flush: true },
      );
      const repair = await NodeFSP.open(this.journalPath, "r+");
      try {
        await repair.truncate(complete);
        await repair.sync();
      } finally {
        await repair.close();
      }
    }
    this.file = await NodeFSP.open(
      this.journalPath,
      NodeFS.constants.O_CREAT |
        NodeFS.constants.O_APPEND |
        NodeFS.constants.O_WRONLY |
        NodeFS.constants.O_NOFOLLOW,
      0o600,
    );
    const directory = await NodeFSP.open(this.directory, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    this.memory = restored;
    for (const [key, value] of requests) this.requests.set(key, value);
    this.sequence = sequence;
    return { schemaVersion: 1 as const, durable: true as const };
  }
  private async serial<T>(work: () => Promise<T>): Promise<T> {
    await this.initialize();
    const pending = this.tail.then(() => {
      if (this.failed || this.closed)
        throw new Error("AWP journal requires restart after an uncertain write");
      return work();
    });
    this.tail = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  mutate(raw: StorageMutation, signal?: AbortSignal) {
    return this.serial(async () => {
      signal?.throwIfAborted();
      const mutation = decodeMutation(raw);
      const commandHash = hash(mutation.command);
      const previous = this.requests.get(mutation.requestId);
      if (previous) {
        if (previous !== commandHash) throw new Error("Conflicting AWP request ID");
        return;
      }
      const next = this.memory.fork();
      await apply(next, mutation.command, signal);
      let command: StorageCommand | null =
        next.revision === this.memory.revision ? null : mutation.command;
      if (command?.type === "observe" || command?.type === "capture")
        command = {
          ...command,
          observation: this.memory.observationDelta(command.observation),
        };
      const entry = {
        schemaVersion: 1 as const,
        sequence: this.sequence + 1,
        requestId: mutation.requestId,
        commandHash,
        command,
      };
      signal?.throwIfAborted();
      try {
        await this.file!.writeFile(JSON.stringify({ entry, checksum: hash(entry) }) + "\n");
        await this.file!.sync();
      } catch {
        this.failed = true;
        throw new Error("AWP journal write is uncertain; restart before retrying");
      }
      this.memory = next;
      this.sequence = entry.sequence;
      this.requests.set(mutation.requestId, commandHash);
      if (command) {
        try {
          for (const scope of scopesOf(command)) await this.project(next, scope);
        } catch {
          this.failed = true;
          throw new Error("AWP journal committed; H2 projection failed. Restart before retrying");
        }
      }
    });
  }
  importHistory(batch: HistoryImport, signal?: AbortSignal) {
    return this.mutate(
      { requestId: NodeCrypto.randomUUID(), command: { type: "importHistory", batch } },
      signal,
    );
  }
  listBackfills(scope: string) {
    return this.serial(() =>
      this.projection ? this.projection.listBackfills(scope) : this.memory.listBackfills(scope),
    );
  }
  capture(observation: Observation, snapshot: DailySnapshot, signal?: AbortSignal) {
    return this.mutate(
      { requestId: NodeCrypto.randomUUID(), command: { type: "capture", observation, snapshot } },
      signal,
    );
  }
  listDailySnapshots(scope: string) {
    return this.serial(() =>
      this.projection
        ? this.projection.listDailySnapshots(scope)
        : this.memory.listDailySnapshots(scope),
    );
  }
  observe(observation: Observation, signal?: AbortSignal) {
    return this.mutate(
      { requestId: NodeCrypto.randomUUID(), command: { type: "observe", observation } },
      signal,
    );
  }
  appendEvents(events: readonly AwpEvent[], signal?: AbortSignal) {
    return this.mutate(
      { requestId: NodeCrypto.randomUUID(), command: { type: "appendEvents", events } },
      signal,
    );
  }
  savePublication(record: PublicationRecord) {
    return this.mutate({
      requestId: NodeCrypto.randomUUID(),
      command: { type: "savePublication", record },
    });
  }
  listPublications(scope?: string) {
    return this.serial(() => this.memory.listPublications(scope));
  }
  saveReview(artifact: ReviewArtifact, signal?: AbortSignal) {
    return this.mutate(
      { requestId: NodeCrypto.randomUUID(), command: { type: "saveReview", artifact } },
      signal,
    );
  }
  private async project(memory: MemoryAwpStorage, scope: string) {
    if (this.projection)
      await this.projection.sync(
        scope,
        await memory.listEvents(scope),
        await memory.listReviews(scope),
        await memory.listDailySnapshots(scope),
        await memory.listBackfills(scope),
      );
  }
  listEvents(scope: string) {
    return this.serial(() =>
      this.projection ? this.projection.listEvents(scope) : this.memory.listEvents(scope),
    );
  }
  listReviews(scope: string) {
    return this.serial(() =>
      this.projection ? this.projection.listReviews(scope) : this.memory.listReviews(scope),
    );
  }
  private async release() {
    await this.projection?.close();
    await this.file?.close();
    this.file = null;
    if (this.lease) {
      await this.lease.close();
      this.lease = null;
      await NodeFSP.unlink(this.lockPath);
    }
    process.removeListener("exit", this.exit);
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      await this.initialization?.catch(() => {});
      await this.tail;
      this.closed = true;
      await this.release();
    })();
    return this.closing;
  }
}
