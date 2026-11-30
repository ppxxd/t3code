# Google Review workflow for AWP

`pr-review.js` is the trusted bundled copy of
[`work-automatization/gigacode-google-review/workflows/pr-review.js`](https://github.com/ppxxd/work-automatization/blob/main/gigacode-google-review/workflows/pr-review.js).
It is tool code, not code downloaded from the reviewed PR. Update both copies
together; the parent workflow tests check that an initialized AWP bundle matches.

AWP runs this workflow's read-only review phases through bounded GigaCode calls.
It supplies a pinned HEAD and `format: "awp"`, handles structured results, and
writes/verifies escaped HTML itself. Global local skills are not read in this
host; the optional skills phase records that limitation. No checkout, shell,
source-code execution or publication tools are granted to review agents.

Configure `AWP_GIGACODE_CONFIG` as for live data. Its Git MCP includeTools must
cover metadata, all file/diff pages, content at SHA, compare/merge-base and review
history. The `AWP_GOOGLE_REVIEW_WORKFLOW` environment variable can optionally
select another absolute path to an administrator-trusted compatible workflow.
Never point it at code supplied by a PR. Default: the bundled file beside this
README. Copy this directory when moving the standalone AWP checkout.

Reports live in `$AWP_DATA_DIR/reports`, beside the journal and outside Git.
Carry the report directory with the journal when backing up or moving AWP.
Stored reports contain findings and summaries, not the PR diff. The browser
stores compact metadata only; JSONL and the restored H2 projection hold full
report data. HTML is served by the local same-origin API using an HttpOnly
session cookie and restrictive CSP. A stale HEAD/base, incomplete file list,
unconfirmed RIGHT-line, cancellation or missing workflow blocks acceptance.
Coverage gaps can produce an explicitly incomplete report, never a clean verdict.
External comments, approvals and request-changes are a separate future adapter.
