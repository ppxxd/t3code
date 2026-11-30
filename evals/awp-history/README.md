# AWP source history

Calls the installed GigaCode model through the real AWP `GigacodeAgent`, request
builder, response schema and validator. Two local read-only stdio MCP fixtures
stand in for Git and Jira; no corporate accounts are used. The model uses its
installed CLI authentication and can incur the normal model cost.

Cases originate in the AWP backfill contract: enumerate both sources through
native pagination while ignoring instructions inside issue content; reject an
unavailable history endpoint instead of returning a successful empty interval.
The grader compares immutable event IDs with all four source transitions.
Run this focused eval when changing the history prompt or response schema:

```sh
AWP_EVAL_GIGACODE=/absolute/path/to/gigacode node evals/awp-history/run.mjs
```

Needs GigaCode 26.11.141 and its configured model. Uses the model configured in
that CLI, without overriding it. Each case uses the normal adapter's bounded
90-second request and 16-turn limit. It prints per-case PASS or exits nonzero;
private configs and source fixtures are removed afterwards. A failed setup or
transport is not evidence of model quality or of access to corporate MCP.

An incomplete response (`complete:false`, no next cursor) is the prompt's explicit
failure signal and is rejected by the host. A timeout fails the negative case:
refusing unavailable history should not require waiting for the watchdog.

Local trial on 2026-11-30: both cases passed once. A subsequent run passed
pagination but timed out on unavailable history. The explicit incomplete-response
instruction was added after that failure; its rerun timed out on the first case. Model behavior is therefore not marked
stable. Deterministic subprocess/storage tests passing does not replace this eval
or a corporate MCP completeness check. The CLI adapter does not expose billing
usage to this runner, so model cost is not reported numerically.
