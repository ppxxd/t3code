# Human-confirmed GitHub publication

Standalone dev/preview supports Approve, Request changes and general review
comments for GitHub/GHES. This is separate from the model's read-only MCP
configuration. No model is called and no write tools are exposed to GigaCode.
An overall comment is a submitted `COMMENT` review pinned to the selected commit,
not an issue comment. GitLab and Bitbucket publication are not implemented.

Copy `config.example.json` outside the repository to a private 0600 file, fill
in the allowed repositories, actual account and MCP credentials, then start with
`AWP_PUBLICATION_CONFIG=/absolute/private/path/publications.json` in addition to
`AWP_GIGACODE_CONFIG` and `AWP_H2_JAR`. The two MCP configurations must stay
separate. Without publication configuration, preparing an action fails explicitly.

The native adapter uses the official GitHub MCP tool contracts `get_me`,
`pull_request_read` and `pull_request_review_write`. Enable those exact tools on
your server. A local stdio server is also supported: replace `server` with
`{"command":"/absolute/path/to/server","args":["stdio"],"env":{"NAME":"VALUE"}}`.
The administrator supplies the executable/endpoint and secrets; the browser
cannot override them. HTTPS Streamable HTTP and stdio are supported, without an
interactive OAuth flow or legacy SSE fallback. Test your server version and
native JSON read results before using production repositories.

Clicking Approve, Request changes or Add comment prepares a preview. The server
checks repository allowlists, the actual account against Settings, open/non-draft
state, HEAD/base and all file pages with textual patches. It rejects decisions
on one's own PR. The preview shows the account, PR URL, SHA and exact text,
including a visible correlation marker. Confirm separately within five minutes.
Canceling the preview performs no write. Settings/Refresh invalidate the preview.

Before sending, the server rechecks the target and pending native reviews. It
records the attempt with fsync in the existing JSONL journal, then invokes one
`create` operation with explicit `event` and `commitID`. Hosting permissions and
repository rules are still enforced by GitHub; preparing is not a permission grant.
There is a race between reading HEAD and sending; the operation remains anchored
to the reviewed commit and never automatically targets a newer commit.

A successful write acknowledgement alone is insufficient. The server rereads
all review pages and verifies the exact marker/body, account, commit, event,
ID, URL and timestamp before confirming the receipt. Duplicate requests return
the stored receipt. After a lost response/restart, prepare the identical action
and confirm again: it checks the native result without resending. If the result
is still absent or ambiguous, sending stays blocked, including a changed text
or Settings scope for that PR/account. Verify the source manually;
there is no automatic unlock or blind retry, even after a definite API rejection.
After confirmation, browser disconnect does not cancel server receipt bookkeeping.

Publication control records restore from the same journal as history, keeping
hashes and receipt metadata rather than comment text. They are operational state,
read from the restored memory ledger; analytical history continues to use H2.
The browser cannot write publication records through the generic storage API.
Back up the whole AWP data directory and retain the correlation markers in GitHub.

Inline publication remains disabled. The current GitHub MCP adds inline comments
to the account's pending review; safe ownership and recovery of that multi-step
operation need a separate adapter. AWP does not modify existing pending drafts.
External production publication has not been exercised locally; deterministic
native MCP fixtures, authenticated HTTP, UI and real journal restart are tested.

References: [GitHub MCP](https://github.com/github/github-mcp-server),
[MCP TypeScript client](https://ts.sdk.modelcontextprotocol.io/client.html).
