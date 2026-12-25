# 0009. Removing the Laya stream and the Pi `triage` mode

- Status: accepted
- Date: 2026-10-01
- Superseded: —

## Context

ADR 0008 did not accept the `--pi-mode triage` mode: the `laya` stream's
scores do not tell labeled files apart from clean ones (AUC 0.389), and
triage costs more than `full`. A consequence of ADR 0008 kept the triage code and the
`pnpm demo:triage` demo as a measurement tool and allowed a Laya calibration
task. The product owner set the condition: if Laya does not help, it goes,
and triage goes with it, since it rests only on Laya's scores.

The Laya-contribution measurement (report outside the repo; recomputation by
an independent reviewer confirmed) covers 16 full runs on the tuning part of
corpus C9 v2: 100 files, of which 60 labeled cases (20 per category) and 40
clean files; 8 runs on `950819e` (`pi@0.5.0`) and 8 on `498626b`
(`pi@0.6.0`). The held-out part was not used.

Measured numbers:

- With Pi, {agw,oss,pi} vs {agw,oss,pi,laya}: without Laya an average of
  59.1 of 60 cases are covered (58–60), with Laya 60. Laya's add-on ignoring
  category is 0.88 cases (0–2); counting category, it is 0 in all 16 runs. In
  6 of 16 runs the add-on is zero; those are not persistent cases but Pi
  misses in that run, picked up by Laya's wide span (22.9 lines on average).
- Without Pi, {agw,oss} vs {agw,oss,laya}: 22 vs 52 cases of 60, the same in
  all 16 runs. But Laya flags 93 of 100 files, including all 40 clean ones,
  and gives no category (`classifier-sensitive` findings land in `unscored`
  in the benchmark), so the category metric scores 0. A "flag every file in
  full" rule would give 60 of 60 with the same failure to discriminate.
- Noise on the 40 clean files: Laya flags 40 of 40, `agw` and `oss` 3 each.
- Cost: 32.8–39.5 s per 100 files (mean 35.2 s) against a total `full` run
  time of 136–174 s, a separate `laya-serve` service; about 7100 lines of
  code and tests in files with `laya` in the name.
- In `full` mode the Pi request is built from the file text alone
  (`buildPiSkillInvocation(fileText)`); Laya scores never enter it: removing
  Laya does not change Pi's findings in `full`.

Measurement limits: only the tuning part; corpus v2 is almost source-code
free (documents), on real code Laya may behave differently; the removal's line
count is estimated by word search, not a built diff. These limits do not
change the verdict: the single argument to "keep" (offline coverage without
VPN) rests on a metric that does not discriminate files.

## Decision

The `laya` stream and the Pi `triage` mode are removed entirely, together
with their requirements, the C9 benchmark and the `triage` demo. Pi's only
mode is `full`.

Compatibility, without which removal is forbidden:

- **History.** The schema stays v8, no new migration, V7 and V8 are not
  edited. The `laya_assessments` table stays in the schema and in existing
  databases; new runs do not write to it. Readers accept the old values
  (`classifier-sensitive`, detector `laya`, reasons `laya-threshold`,
  `agw-oss-finding`, `first-phase-uncertain`, `pi-not-selected`, `piReviews`,
  the `triage` mode and `layaAssessments` in `summary_json`): new runs do not
  write these values, but reading them is not rejected. Dropping the table
  would destroy user data for zero gain.
- **Fingerprints.** The stream configuration hash and the request snapshot
  keep the old literals (`piMode: "full"`, the default threshold,
  `laya: null`) — following the `judge: "off"` field: otherwise every
  existing database would lose its cache and its interrupted `full` run
  resume.
- **Report format.** `findings.json` stays `schemaVersion: 2`: readers in the
  repository (the viewer is embedded in every report, the dashboard) accept
  it without `layaAssessments` and without the threshold, and old reports
  keep opening with their own embedded viewer. New reports do not write
  `layaAssessments` or the threshold, and write the mode as the constant
  `full`. Bumping the version serves nothing: no reader needs to tell old
  documents from new ones.
- **CLI and configuration.** `--pi-mode`, `--pi-triage-threshold` and
  `--streams laya` exit with code 2 and an explicit "removed" message with a
  link to this ADR, not an unknown-flag help message and not silent ignoring: a
  launch that asked for the classifier or the selective mode must not look
  like an ordinary full run. The `laya`, `piMode`, `piTriageThreshold` keys in
  a `--config` file exit with code 2 naming the key; in an auto-discovered
  repository config they are ignored with a warning (like the other
  privileged keys), so a foreign repository with a stale config stays
  scannable. The `CODE_SCANNER_LAYA_*` variables are no longer read and are
  silently ignored.
- **Resume.** `triage` runs and runs with the `laya` stream are readable but
  not resumable (an explicit error). The dashboard does not offer `laya` or
  the mode.
- **Benchmarks and demos.** The measurement and selection harnesses, the
  `corpus:c9` and `demo:triage` scripts, and the Laya demo code are removed.
  The evidence lives in this ADR, ADR 0008 and the closed git history (the
  last commit holding Laya code).
- **Specs.** The `detector-laya` and `triage-benchmark` specs are withdrawn
  in full; the rest change through the `remove-laya-triage` OpenSpec delta.
- **Dependencies.** There are no Laya-specific dependencies (an HTTP client
  over `fetch`), `pnpm-lock.yaml` does not change.

## Alternatives

- **Keep Laya optional.** Rejected: contribution over Pi is 0 counting
  category; without Pi it is file-level coverage with 40 false files out of
  40; the price — a service, about 7100 lines and surface in the panel,
  history and demo. `agw`+`oss` gives the offline mode more honestly (22 of
  60, 3 noisy files out of 40).
- **Calibrate Laya (ADR 0008's return conditions).** Rejected by the owner:
  no reason to invest work in a component that adds nothing over Pi.
- **Remove Laya, keep triage on `agw`/`oss`.** Rejected: selection by
  `agw`/`oss` covers 37 of 100 files (33 labeled, 4 clean) and is clearly
  insufficient (ADR 0008).
- **A V9 migration dropping `laya_assessments` and re-encoding old
  values.** Rejected: destroys data and breaks rollback to the previous
  program version; tolerant reading is cheaper and safer.
- **Silently ignore the removed flags.** Rejected: switching the mode behind
  the user's back.

## Consequences

- ADR 0008 is partially superseded: its "triage not accepted" verdict stands,
  the "triage code and demo stay as a measurement tool" consequence is
  revoked.
- The Laya calibration task closes by the "remove" decision; the next step is
  executing the removal plan (the `remove-laya-triage` OpenSpec change).
- Old data stays readable; the schema and the kind and reason enums keep
  deprecated read-only values (marked in code and specs).
- With C9 goes the only labeled corpus (the selection harness fixtures) and
  its matcher, which also measured Pi (59.1 of 60). Re-measuring Pi (a new
  version) is possible only by restoring the corpus from closed history.
- Rollback: the last commit with Laya code in closed history and ADR 0008
  keep the return point.
- Risk: the contribution estimate is on a source-code-free corpus; on real
  code Laya's contribution is unmeasured. Returning to the idea needs a new
  measurement.
