// @effect-diagnostics nodeBuiltinImport:off - Private durable HTML artifacts belong to the standalone server, outside any reviewed checkout.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const inline = (text: string) =>
  escape(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
function render(markdown: string) {
  const lines = markdown.split("\n"),
    output: string[] = [];
  let code = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.startsWith("```")) {
      code = !code;
      output.push(code ? "<pre><code>" : "</code></pre>");
      continue;
    }
    if (code) {
      output.push(escape(line) + "\n");
      continue;
    }
    const heading = /^(#{1,4}) (.*)$/.exec(line);
    if (heading) {
      output.push(`<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`);
      continue;
    }
    if (line.startsWith("|") && /^\|[ :|-]+\|$/.test(lines[index + 1] ?? "")) {
      const cells = (row: string, tag: string) =>
        row
          .split("|")
          .slice(1, -1)
          .map((cell) => `<${tag}>${inline(cell.trim())}</${tag}>`)
          .join("");
      output.push(`<div class="table"><table><thead><tr>${cells(line, "th")}</tr></thead><tbody>`);
      index++;
      while (lines[index + 1]?.startsWith("|"))
        output.push(`<tr>${cells(lines[++index]!, "td")}</tr>`);
      output.push("</tbody></table></div>");
      continue;
    }
    if (line) output.push(`<p>${inline(line)}</p>`);
  }
  return output.join("\n") + (code ? "</code></pre>" : "");
}
export class ReviewReports {
  constructor(private readonly directory: string) {}
  async write(markdown: string, headSha: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    await NodeFSP.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const stat = await NodeFSP.lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error("AWP reports require a real directory");
    const id = NodeCrypto.randomUUID();
    const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="referrer" content="no-referrer"><title>Google Review · ${escape(headSha)}</title><style>body{max-width:1000px;margin:40px auto;padding:0 24px;font:16px/1.6 system-ui;color:#182234;background:#f5f7fb}h1,h2,h3,h4{line-height:1.3;margin-top:1.5em}p{white-space:pre-wrap;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:20px;border:1px solid #c7ced9;border-radius:12px;background:#fff}table{border-collapse:collapse;width:100%}th,td{text-align:left;border:1px solid #8b98ac;padding:12px;min-width:180px}.table{overflow-x:auto}h2{border-bottom:1px solid #8b98ac;padding-bottom:10px}header{font-size:13px;color:#526078}@media(prefers-color-scheme:dark){body{background:#10151e;color:#e3e9f3}pre{background:#19212f;border-color:#364258}header{color:#acb9cd}}</style><header>Google Review · HEAD ${escape(headSha)} · ${id}</header><main>${render(markdown)}</main></html>`;
    if (Buffer.byteLength(html) > 4 * 1024 * 1024)
      throw new Error("AWP review report exceeds 4 MiB");
    const file = await NodeFSP.open(NodePath.join(this.directory, id + ".html"), "wx", 0o600);
    try {
      await file.writeFile(html);
      await file.sync();
    } finally {
      await file.close();
    }
    const directory = await NodeFSP.open(this.directory, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    if ((await this.read(id)) !== html) throw new Error("AWP report verification failed");
    return id;
  }
  async read(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("AWP invalid report ID");
    const file = await NodeFSP.open(
      NodePath.join(this.directory, id + ".html"),
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error("AWP invalid report file");
      return await file.readFile("utf8");
    } finally {
      await file.close();
    }
  }
}
