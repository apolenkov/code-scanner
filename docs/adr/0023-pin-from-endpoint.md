# 0023. Pinning pi from endpoint data instead of a deployment passport

- Status: accepted
- Date: 2026-10-06
- Superseded: —

## Context

`pi` results are reused across runs only when `pi.modelRevision` and
`pi.routeFingerprint` are pinned in the trusted `--config` (the
detector-pi-agent-limits spec). Without pins, a repeated scan sends eligible files
to the model again.

The gateway has no deployment passport. The endpoint reports only the model
id; the chat response carries `system_fingerprint` (the server build), and the
`x-litellm-model-id` header — the deployment identifier in the LiteLLM pool.
Verified against the live endpoint: three requests in a row returned the same
values.

## Decision

Trusted-config key `pi.pinFromEndpoint: true` (mutually exclusive with manual
pins; the repository config does not read it, like the whole `pi` section). At
the start of a run with the `pi` stream, the CLI queries the chat twice (one
response token, address and model from the shipped pi profile, key
`LLM_API_KEY`) and pins `modelRevision` to the response's `model`,
`routeFingerprint` to `<system_fingerprint>+<x-litellm-model-id>`. The two
requests must agree: otherwise the pool is load-balancing, and the run proceeds
without pins and without a cache, with one reason line. The skills hash stays
in the fingerprint (`+skill.<12 hex>`). A run's results enter the persistent
cache only after a confirming probe at the end returns the same values (if the
probe does not answer or the values differ, results are not written). Preflight
prints the pin source (`from endpoint`), not the values.

The probe is not a second review transport: it is one token per run, review
still goes through the Pi process, ADR 0021 stands.

## Residual risk

Accepted by the owner (2026-10-06) without mitigations:

- `system_fingerprint` and `x-litellm-model-id` describe the server build and
  deployment, not the weights. A weight swap inside the same build changes
  neither the model id nor the fingerprint, and a pinned cache keeps serving
  old verdicts.
- A stale "clean" lives until a full scan without the cache (`--no-cache`)
  runs. A scheduled full scan MUST run with `--no-cache`; this repository has
  no scheduled job, the operator sets the schedule. The safety net for a
  forgotten full scan: the scanner remembers the date of the last `--no-cache`
  run and preflight prints a warning when more than 35 days have passed; it
  launches and blocks nothing itself.
- A deployment change inside one run, between probes, is not detected; the
  window is the run's duration.
- Cache writes are deferred to the end of the run: a killed run saves no cache
  progress (resume works through a separate mechanism).
- Scans from the UI (`code-scanner ui`) with this key run without pins: the
  probe is built into the `scan` command only.

## Alternatives

- Demand a gateway deployment passport: such a document may not exist within
  reach.
- Watch the fingerprint in the background every 60 s: more complex and still
  misses a weight swap; an end-of-run probe with deferred writes is enough.
- Take pins from `/v1/models`: it holds only the model id, no fingerprint.

## Consequences

A re-scan with no changes reuses model answers from the cache. Changing the
skill changes the cache key. Returning to a previous skill makes its old
entries valid again.
