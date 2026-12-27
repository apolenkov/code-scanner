# Checks

The scanner gets the file list from Git and passes it to the selected independent
checks. By default only the local `oss` stream runs (Gitleaks and the person-name
(FIO) rules). The external streams `agw`, `pi` and HTTP detectors are attached
explicitly through
`--streams` or a trusted `--config` file; without them the scanner prints that the
external check is off. `--streams` takes the stream identifiers from the first column
of the table. Gitleaks checks the selected files in one run and attributes findings to
the matching paths.

**Coverage boundary.** The scanner checks only the tracked files of the current state
(`git ls-files`), not the commit history. A secret removed from `HEAD` but still in
the history will not be found. Check history separately, outside the tool, for
example `gitleaks git . --redact`; in this repository `pnpm check:push` checks the new
commits of the branch, and the full set `pnpm check:full` (plus pre-push when pushing
to `main` and on fallback to the full set) scans the `HEAD` tree and the whole history
(see `lefthook.yml`). A secret found in history: revoke and replace it first, clean the
history after.

| Stream (id) | What it looks for                                           | Text transmission                                               |
| ----------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| `agw`       | Entities through the remote AGW API                         | Text chunks go to the address in `AGW_BASE_URL`                 |
| `pi`        | Secrets through `pi` and the `code-secret-scan` profile     | The file text goes to an LLM at the address in the `pi` profile |
| `oss`       | Gitleaks: keys, domains, markers; local rules: person names | Everything stays on the computer                                |

The `pi` stream works only in `full` mode: the model reads every eligible file. By
default small files go in one batched call (several files in a single model call — it
saves repeating the prompt); refuse the batch mode with the `--no-pi-batch` flag or
`piBatch:false` in the trusted `--config`.

A large file is checked by `pi` in windows: if the file's token estimate
(`(len − digits)/3.5 + digits + lines·1.5`: every digit is a separate token) exceeds
`piWindowTokens` of the trusted `--config` (48,000 by default), the file is split by
lines into non-overlapping windows, each window goes out as a separate call with real
line numbers, and the findings are verified against the full text and merged. A file
counts as checked only when all windows were checked: one window failing is a file
error, while findings from already-checked windows stay in the report. In the report
such a file carries the `pi-windowed` diagnostic (the window count stays in the
detector result: adapter messages are not copied into the report). A provider response
about model-context overflow gives the `pi-context-exceeded` code and is not retried —
the same input reproduces the failure. The detector version is
`pi@0.9.0:<model>` (`+batch` in batch mode): results from an older version are not
reused from the cache.

`pi` results are reused across runs (a cache keyed by file content hash, detector
version and configuration) only with a pinned deployment. The version is pinned by
operator pins (the trusted `--config` carries a `pi` section with both fields) or by
`pi.pinFromEndpoint: true`: the scanner polls the endpoint twice itself at the start of
the run and confirms the values with a repeat probe at the end (ADR 0023). The scanner
does not guess pins and does not substitute a model identifier for them. The endpoint
does not reveal the revision: `GET /v1/models` returns only `id`, a nominal `created`
date and `owned_by`, so `model-a` is a model name, not its revision, and must not go
into `modelRevision`: after a silent weight change under the same name, the cache
would say "checked" about a different model. The route hints from the response
(`system_fingerprint` and the `x-litellm-model-id` header) describe the server build
and deployment, not the weights. The owner accepted the residual risk: a weight swap
inside the same build is not caught by the cache, so a scheduled full scan with
`--no-cache` is needed; the preflight warns when no such scan ran for more than 35
days. Until pins are set, `pi` results are not reused.

Example trusted config for manually pinned Pi runs (it does not enable Pi by itself).
Replace the illustrative provider, key-variable name, model and address with the
chosen profile values, and both pins with the actual verified deployment identity.
The example assumes a local model service; for a remote service use its approved
HTTPS address.
If those pins are unknown, omit both fields; do not use the example values.

```json
{
  "schemaVersion": 1,
  "pi": {
    "providerId": "example-provider",
    "apiKeyEnv": "EXAMPLE_API_KEY",
    "modelId": "example-model",
    "baseUrl": "http://127.0.0.1:8080/v1",
    "modelRevision": "example-revision",
    "routeFingerprint": "example-route"
  }
}
```

Set the named key variable in the environment, not in the config, and select Pi
explicitly with `--streams pi` and `--config`. See [installation](../../ONBOARDING.md)
before running against an approved endpoint.

To the route fingerprint the scanner itself adds the hash of the skills the run
reads, so editing a skill resets the cache without a manual version bump. Without
pins, `pi` results are neither read from nor written to the cache — every repeat run
pays for all files again; `scan` says so in a line at the top of its output. A repeat
pinned run with no changes makes 0 model calls.

Unresolved and unmeasured — `docs/open-questions.md`.

The `pi` reasoning level (`--thinking`) is set by the `piThinking` key of the trusted
`--config` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`); the default is
`low`. `off` is roughly 1.4–2.0× faster but loses a visible share of findings on real
repositories, so the default was not changed (the comparison order is in
`docs/development/recall-measurements.md`). An untrusted config inside the repository
ignores the key; changing the level changes the configuration hash, and results of the
two levels never mix.

Connecting your own commands and HTTP detectors through the configuration is a
separate optional extension.

## The binary-file and archive check boundary

What the `oss` stream checks inside binary files and archives, and what it does not,
is described in
[docs/architecture/file-handling.md](../architecture/file-handling.md#the-binary-file-and-archive-check-boundary).
