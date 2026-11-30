// @effect-diagnostics nodeBuiltinImport:off - Standalone Vite adapter owns the private JVM pipe and temporary compilation output.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";
import { AwpEvent, ReviewArtifact, DailySnapshot, BackfillReceipt } from "@t3tools/contracts/awp";

export interface HistoryProjection {
  initialize(): Promise<void>;
  sync(
    scope: string,
    events: readonly AwpEvent[],
    reviews: readonly ReviewArtifact[],
    snapshots?: readonly DailySnapshot[],
    backfills?: readonly BackfillReceipt[],
  ): Promise<void>;
  listEvents(scope: string): Promise<readonly AwpEvent[]>;
  listReviews(scope: string): Promise<readonly ReviewArtifact[]>;
  listDailySnapshots(scope: string): Promise<readonly DailySnapshot[]>;
  listBackfills(scope: string): Promise<readonly BackfillReceipt[]>;
  close(): Promise<void>;
}
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(AwpEvent));
const decodeBackfills = Schema.decodeUnknownSync(Schema.Array(BackfillReceipt));
const decodeDaily = Schema.decodeUnknownSync(Schema.Array(DailySnapshot));
const decodeReviews = Schema.decodeUnknownSync(Schema.Array(ReviewArtifact));
const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

export class H2Projection implements HistoryProjection {
  private child: NodeChildProcess.ChildProcessWithoutNullStreams | null = null;
  private output: string | null = null;
  private exited: Promise<void> | null = null;
  private failure: Error | null = null;
  private pending: { resolve: (line: string) => void; reject: (error: Error) => void } | null =
    null;
  constructor(
    private readonly jar = process.env.AWP_H2_JAR,
    private readonly source = NodePath.resolve(import.meta.dirname, "../../../../infra/awp/h2"),
  ) {}
  async initialize() {
    if (this.child) throw new Error("AWP H2 projection already started");
    if (!this.jar)
      throw new Error("AWP H2 requires AWP_H2_JAR pointing to a local H2 2.x JDBC JAR");
    await NodeFSP.access(this.jar);
    this.failure = null;
    this.output = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-h2-"));
    try {
      await execFile("javac", [
        "-d",
        this.output,
        NodePath.join(this.source, "AwpDatabase.java"),
        NodePath.join(this.source, "AwpProjection.java"),
      ]);
      const ready = this.response();
      const child = NodeChildProcess.spawn(
        "java",
        [
          "-cp",
          [this.output, NodePath.resolve(this.jar)].join(NodePath.delimiter),
          "AwpProjection",
          this.source,
        ],
        { stdio: "pipe", shell: false },
      );
      this.child = child;
      const fail = () => {
        this.failure = new Error("AWP H2 projection stopped; restart to restore the journal");
        this.pending?.reject(this.failure);
        this.pending = null;
      };
      child.once("error", fail);
      child.stdin.on("error", fail);
      child.stderr.resume();
      this.exited = new Promise((resolve) =>
        child.once("close", () => {
          fail();
          resolve();
        }),
      );
      const lines = NodeReadline.createInterface({ input: child.stdout });
      lines.on("line", (line) => {
        this.pending?.resolve(line);
        this.pending = null;
      });
      if ((await ready) !== "ready") throw new Error("AWP H2 startup protocol failed");
    } catch (cause) {
      await this.close();
      throw cause;
    }
  }
  private response(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.pending) return Promise.reject(new Error("AWP H2 concurrent pipe request"));
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
    });
  }
  private async request(fields: readonly string[]) {
    if (!this.child) throw new Error("AWP H2 projection is not initialized");
    const response = this.response();
    this.child.stdin.write(
      fields.map((value) => Buffer.from(value).toString("base64")).join("\t") + "\n",
    );
    const [status, ...values] = (await response).split("\t");
    if (status !== "ok")
      throw new Error("AWP H2 projection query failed; restart to restore the journal");
    return values.map(
      (value) => JSON.parse(Buffer.from(value, "base64").toString("utf8")) as unknown,
    );
  }
  async sync(
    scope: string,
    events: readonly AwpEvent[],
    reviews: readonly ReviewArtifact[],
    snapshots: readonly DailySnapshot[] = [],
    backfills: readonly BackfillReceipt[] = [],
  ) {
    await this.request([
      "sync",
      scope,
      String(events.length),
      ...events.flatMap((event) => [
        event.eventId,
        event.entityId,
        event.type,
        String(event.revision),
        event.observedAt,
        event.occurredAt ?? "",
        event.sensitivity,
        JSON.stringify(event),
      ]),
      String(reviews.length),
      ...reviews.flatMap((review) => [
        JSON.stringify([scope, review.id]),
        review.createdAt,
        review.sensitivity,
        JSON.stringify(review),
      ]),
      String(snapshots.length),
      ...snapshots.flatMap((snapshot) => [
        snapshot.date,
        snapshot.observedAt,
        snapshot.sensitivity,
        JSON.stringify(snapshot),
      ]),
      String(backfills.length),
      ...backfills.flatMap((receipt) => [receipt.from, receipt.to, JSON.stringify(receipt)]),
    ]);
  }
  async listBackfills(scope: string) {
    return decodeBackfills(await this.request(["backfills", scope]));
  }
  async listDailySnapshots(scope: string) {
    return decodeDaily(await this.request(["daily", scope]));
  }
  async listEvents(scope: string) {
    return decodeEvents(await this.request(["events", scope]));
  }
  async listReviews(scope: string) {
    return decodeReviews(await this.request(["reviews", scope]));
  }
  async close() {
    this.child?.stdin.end();
    await this.exited;
    this.child = null;
    this.exited = null;
    if (this.output) await NodeFSP.rm(this.output, { recursive: true, force: true });
    this.output = null;
  }
}
