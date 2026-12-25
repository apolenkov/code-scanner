# Findings baseline

A repeat scan shows already-reviewed findings again and exits with code `1`. So that a
CI gate reacts only to new items, record a baseline and pass it on later runs:

```bash
export CODESCAN_BASELINE_KEY="$(openssl rand -hex 32)"   # once; store outside the repository
pnpm cli scan <path> --write-baseline baseline.json
pnpm cli scan <path> --baseline baseline.json
```

Baseline keys are computed as HMAC-SHA256 with a secret from the environment variable
`CODESCAN_BASELINE_KEY`. It is needed only with `--baseline` or `--write-baseline`
(without these flags `scan` does not read it); unset, empty, whitespace-only or shorter
than 16 characters gives code `2` before detectors start, with no fallback to an
unkeyed hash. Surrounding whitespace of the value is trimmed. Generate a key with
`openssl rand -hex 32`. In CI set it as a masked project variable; locally keep it in a
secrets manager (for example, Keychain), not in the repository and not in a `.env`
inside the scanned tree. A `.env` file for `CODESCAN_BASELINE_KEY` is not supported:
`CODESCAN_*` variables from it are ignored, the key comes only from the shell or CI
environment. Custom detectors cannot reference `CODESCAN_*` and `CODE_SCANNER_*`
variables from `headersEnv` (a configuration error, code `2`), so the key never goes to
child processes. `scan` never prints or writes the key value anywhere: not to output,
errors, the report, history or the baseline file.

`baseline.json` holds only sorted keys (`{"version":2,"keys":[…]}`), file mode 0600.
A key is computed from the finding kind, path and masked fragment, without the line
number: inserting lines above a finding does not "revive" it. The baseline is a
multiset: a key repeats as many times as findings with that key were accepted, and each
match "spends" one entry. So a new value with the same mask in the same file and the
same kind stays a finding: one accepted, two found — one suppressed. For a group of
duplicate files every path has its own key, and a finding is suppressed only when the
remainder exists for all of its keys. Suppressed findings do not affect exit code `1`
(the baseline does not suppress check errors), and the summary line of `scan` names
their count (`…, 2 findings suppressed by baseline`). The report, `summary.json` and
history stay as before and contain all findings. A file without repeated keys remains
valid.

Changing the key means rebuilding the baseline: a baseline built with another key is
indistinguishable from one with an empty intersection — it suppresses nothing, findings
stay open (code `1`), and it is not an error; when 0 of N baseline keys matched yet
there are findings, `scan` writes one stderr warning: "0 of N baseline keys matched;
was the baseline built with another CODESCAN_BASELINE_KEY?". Migration from version 1
(unkeyed SHA-256, `{"version":1,…}`): such a file is rejected with code `2` and the
message "run once with --write-baseline only (without --baseline)". Set the key and
rewrite the baseline in a trusted pipeline, with one run of `--write-baseline` only
(without `--baseline`): old hashes are not converted into keyed ones.

Limits. The fragment is masked (a value up to 8 characters collapses to "…", longer —
the first two and last two characters plus the length), so rotating a secret to a new
value with the same edges and length in the same file stays suppressed: the key cannot
tell such values apart. With `--mask-edge 0` only the length survives, so a replacement
with any value of the same length in the same file and kind stays suppressed.
`--mask-edge 1` takes the middle. The key depends on the width, so write and apply the
baseline with the same `--mask-edge`. A baseline of another width does not suppress
findings with values longer than 8 characters; a value up to 8 characters collapses to
"…" at any width and its key does not change. When no key matched, `scan` prints a
warning, and at a non-default width it follows with a `note:` line repeating this
reminder. When only short values matched, there is no warning and the other findings
stay open. Under `--reveal` the keys are still taken from the masked fragment. Without
the secret the baseline cannot be brute-forced over values, but leaking the key
together with the baseline file restores the old picture (paths, kinds, edges and
length can be reconstructed), so the key and the baseline are not stored in one place.
The baseline acts as an allowlist: rebuild it only in a trusted pipeline and do not
keep it in the scanned tree, or the repository's author could hide findings (if the
file sits inside the tree, `scan` prints a stderr warning but does not fail). A run
that did not finish is not written by `--write-baseline`: the previous file stays
untouched. `--baseline` reads only a regular file (not a link) up to 4 MiB; otherwise,
as with invalid content, `scan` exits with code `2` without printing the content.
`--write-baseline` can be combined with `--baseline`: the full key set of the current
run is written (with repeats), and the exit code is decided by findings and check
errors, as usual.
