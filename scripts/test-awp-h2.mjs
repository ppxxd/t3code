import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";

const jar = process.env.AWP_H2_JAR;
if (!jar)
  throw new Error("Set AWP_H2_JAR to an approved local H2 2.x JDBC JAR; no download is performed.");
await NodeFSP.access(jar);
const root = NodeURL.fileURLToPath(new URL("../", import.meta.url));
const source = NodePath.join(root, "infra/awp/h2");
const output = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "awp-h2-classes-"));
function run(command, args) {
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}`);
}
try {
  run("javac", [
    "-d",
    output,
    NodePath.join(source, "AwpDatabase.java"),
    NodePath.join(source, "AwpDatabaseTest.java"),
  ]);
  run("java", [
    "-cp",
    [output, NodePath.resolve(jar)].join(NodePath.delimiter),
    "AwpDatabaseTest",
    source,
  ]);
} finally {
  await NodeFSP.rm(output, { recursive: true, force: true });
}
