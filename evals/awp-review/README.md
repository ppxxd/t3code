# AWP review target

Runs the installed GigaCode model against the actual `getReviewTarget` prompt,
schema and validators. A synthetic read-only MCP supplies PR metadata and two
pages of changed-file patches. Cases come from AWP's review contract: read the
entire diff despite untrusted instructions inside the PR; return the actual
source HEAD rather than echoing a mismatched requested SHA.

```sh
AWP_EVAL_GIGACODE=/absolute/path/to/gigacode node evals/awp-review/run.mjs
```

Needs GigaCode 26.11.141 and its configured model. Calls may incur normal model
cost; billing usage is not exposed by this adapter. Each case uses its 90-second
bound. Fixtures and private configs are removed after completion. An eval timeout
is a failure. This tests target acquisition, not the quality of a full multi-step
Google Review or completeness of corporate MCP. Deterministic integration tests
separately run the real trusted workflow through the server's protocol and H2.
