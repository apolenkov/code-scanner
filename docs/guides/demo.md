# Reviewing the demo report

What the report should look like after the demo. The run commands and the variables
you need are in the [run description](usage.md#demo).

## How to review the demo report

Masked report lines by themselves do not confirm the demo — compare the findings with
the sources of the `examples/demo-repo/` fixture: 26 synthetic files with fictional
data:

| File in the report                                | What it holds                                         | Expected `kind`          |
| ------------------------------------------------- | ----------------------------------------------------- | ------------------------ |
| `data/person-record.json`                         | a fictional record with a name and contacts           | `person-name`            |
| `notes/long-mixed-notes.md`                       | scattered fragments with names and amounts            | `person-name`            |
| `contracts/marked-contract.md`                    | the `Коммерческая тайна` ("Commercial Secret") marker | `confidentiality-marker` |
| `README.md`, `docs/company-guide.md`              | the domain `intranet.demo.invalid`                    | `internal-domain`        |
| `config/auth-example.ts` (+ a byte-for-byte copy) | a fake PAT format, not valid                          | `credential-secret`      |

A regular report masks the excerpt but keeps the path, line, `kind` and detector
attribution — enough for the comparison. Note: an excerpt is a fragment, not the whole
line.

In a new catalog, press **Details** on a finding: it shows the human-readable signal
kind, the check streams and, for new `oss` results, the specific Gitleaks or
person-name (FIO) engine. The button is keyboard-accessible. Above the table there are counters of
checked files, findings and incomplete checks; sorting is by importance, path or
source. In old reports the engine may be marked unknown: it cannot be reliably
reconstructed from the older data. The "masked excerpt" note means the full value
must be checked in the source file at the given line.

In `summary.json` the `coverage` field gives `checked`/`skipped`/`errors` per stream.
If `errors` is above zero, `scan` with no findings exits with code `3`
([exit codes](usage.md#exit-codes)). `comparison.json` additionally shows Pi coverage
per path, the call count per group of identical content, and `piReason` for
`not-selected` (in full mode such paths do not exist).

To see readable excerpts on this synthetic fixture, run from the repository root:

```bash
run_dir="$(find examples/.demo-work -mindepth 1 -maxdepth 1 -type d -name 'run-*' -print | sort | tail -n 1)"
pnpm cli scan "$run_dir/repo" --streams oss --reveal --domains-file examples/demo-domains.txt --out "$run_dir/reveal-report-oss" --no-fail
```

Open `$run_dir/reveal-report-oss/index.html`.

- The command runs `oss` only — the AGW/Pi attribution stays in the original masked
  report.
- `--reveal` writes open text into the report directory: for real repositories and for
  forwarding this is unsafe — here it is acceptable because the fixture is synthetic.
- The report with `--reveal` contains open text. It stays only in the synthetic example
  and is not part of the standard comparison.
