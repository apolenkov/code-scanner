# Architecture decisions (ADR)

Decisions that code, specs and documentation reference. One file — one
decision; numbering is continuous and a number is never reused. Changing a
decision — add a new ADR. A decision replaced entirely is deleted: its
measurement numbers move to `docs/evidence/`, its essence in one line goes to
the replacing ADR. On a partial replacement the old ADR stays marked
"Superseded: NNNN (partially: …)".

Template:

```
# NNNN. Title

- Status: accepted | rejected
- Date: YYYY-MM-DD
- Superseded: — | NNNN (partially: what exactly)

## Context
## Decision
## Alternatives
## Consequences
```

| №    | Decision                                                  | Status   |
| ---- | --------------------------------------------------------- | -------- |
| 0001 | Resetting history v6 when adding the Pi selection status  | accepted |
| 0002 | Ready-made OSS solutions instead of custom infrastructure | accepted |
| 0003 | Closing the realpath→open race with an inode check        | accepted |
| 0004 | The AGW chunk is bounded by the field limit, not tokens   | accepted |
| 0005 | Packing small files into AGW requests                     | accepted |
| 0006 | Immutable manifest of the original file set               | accepted |
| 0007 | Independent verification of linter suppressions           | accepted |
| 0008 | Selective Pi mode (`triage`) not accepted                 | accepted |
| 0009 | Removing the Laya stream and the Pi `triage` mode         | accepted |
| 0010 | Pi batch mode (opt-in; default — ADR 0011)                | accepted |
| 0011 | Pi batch mode by default                                  | accepted |
| 0015 | Live progress snapshot in `progress_json` (schema v9)     | accepted |
| 0016 | Dashboard directory browser and new-scan queue            | accepted |
| 0017 | Check control: skip, catch-up, auto-retry                 | accepted |
| 0018 | Showing the finding's line from the scan commit's blob    | accepted |
| 0019 | Pi as the configured model's provider                     | accepted |
| 0021 | Direct call of the configured model vs the Pi process     | accepted |
| 0022 | Cheap filter before the model: measured, not adopting     | accepted |
| 0023 | Pinning pi from endpoint data vs a passport               | accepted |
| 0024 | Two pin contexts for tail recovery                        | accepted |
| 0025 | Pi windows for files beyond the model's context           | accepted |
| 0026 | Checks in GitHub Actions                                  | accepted |
| 0027 | Own SHA-256 in the domain                                 | accepted |
| 0028 | Cutting the classifier gate and history migrations        | accepted |
