# Access to findings: suppression, serve, line context

The details behind the [SECURITY.md](../../SECURITY.md) policy on finding access.

## Finding suppression and `serve` access

The scanned repository is untrusted: the `oss` stream runs gitleaks with
`--ignore-gitleaks-allow` and does not admit a `.gitleaksignore` from the repository
(files are copied into a subdirectory, a nested `.gitleaksignore` is ignored), so the
repository's author cannot hide findings. `serve` by default, like `ui`, requires a
token (random per run or `CODESCAN_UI_TOKEN`, login via `/?token=`), so another machine
user cannot read the report; `--no-auth` turns the check off deliberately.

The baseline (`--baseline`, `--write-baseline`) is an allowlist of findings by keyed
hashes: it suppresses findings only in the exit code, and the report stays complete. It
does not suppress file check errors: a run with them and no other findings gives code
`3`. The baseline file is read as a bounded regular file (at most 4 MiB, no symbolic
links), written atomically with mode `0600`, and holds only HMAC-SHA256 of the finding
kind, path and masked fragment (format version 2). The secret is the environment
variable `CODESCAN_BASELINE_KEY` (at least 16 characters; a masked variable in CI, a
secrets manager locally); it is a CI-level secret: it never enters the configuration,
the request fingerprint, the report, history, output or error messages, and without it
`scan` with baseline flags does not start and never falls back to an unkeyed hash. A
version 1 file (plain SHA-256) is rejected. It is a multiset: a key repeats as many
times as findings were accepted, and each match spends one entry, so a new value with
the same mask in the same place is not hidden behind an already-accepted one. Without
the key the baseline cannot be brute-forced over values; leaking the key together with
the baseline file gives the picture unkeyed SHA-256 used to give: brute force
restores paths, kinds, edges and length, so such a baseline is as sensitive as a masked
report, and the key and the baseline are not stored together. A baseline built with
another key suppresses nothing, and changing the key requires rebuilding the baseline.
A secret rotation with the same mask (edges and length) in the same place stays
suppressed. If the file lies in the scanned repository, its author can hide findings
(`scan` warns about it in stderr), so rebuild the baseline only in a trusted pipeline,
never keep it in the scanned tree, and review its changes in a PR like a policy edit.

## Dashboard line context

On the button, the dashboard reads a window of lines from the scan's commit blob
(`git cat-file blob <headSha>:./<path>` from the scan target's directory — the path is
relative, so a subdirectory scan reads too) and stores nothing: the lines live only in
the `GET /api/scans/:id/context` response with `Cache-Control: no-store`. The path
must be in this scan's `scan_manifest` with a file mode, otherwise 404 without
distinguishing "no file" from "foreign path"; secret file types from one server-side
list are never shown (422 without text): suffixes `.pem`, `.key`, `.p12`, `.pfx`,
`.jks`, `.kdbx`, `.gpg`, `.asc`, `.ovpn`, `.keystore`, `.p8`, `.ppk`, `.tfstate`; names
`.netrc`, `.pgpass`, `.htpasswd`, `.env` (and `*.env.*`), `.npmrc`, `credentials`,
`.git-credentials`, `.pypirc`, `.s3cfg`, `.boto`, `.dockercfg`; prefixes `id_rsa`,
`id_ed25519`, `id_ecdsa`, `id_dsa`, `secrets.`. Response lines are at most 400 code
points (`truncated: true` on truncation); control and C1 characters, `U+FEFF`,
`U+061C`, zero-width, bidi ranges, `U+2060–U+2064`, isolates and `U+FFF9–U+FFFB` are
replaced by a visible marker without shifting the length (the tab is kept). The blob is
decoded by the same `decodeFile` as in the scan, and the sha256 of the decoded text is
checked against the manifest's sha256 — a mismatch gives an honest 409, not
substituted file lines. Reading is `spawn` without a shell as an argument array, the
`core.fsmonitor=false` pin, an allowlisted environment, a 1 MiB output cap, a 10 s
timeout with SIGKILL; one context in flight per process. Under `--no-auth` the endpoint
is closed (403), `GET /api/health` returns `context: false`, and the button is not
shown. Masking stays in `normalizeAll`: the server neither knows nor reveals the raw
finding value.

What counts as a vulnerability: a line outside this scan's manifest; bypassing the
refusal list; file lines landing in the DB, reports, `findings.json`/SARIF, SSE, export
or logs; caching lines on the server or the client; showing context without a token,
without the `X-Codescan-Request: 1` header, or from a foreign Origin.
