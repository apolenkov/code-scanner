# Verification materials (evidence)

This is where the measurement summaries referenced by ADRs and specifications
live. Summaries and numbers on synthetic data only: no file excerpts, real
paths or findings may appear in these documents. Raw run logs are kept outside
the repository.

| Document                                        | About                                                                    | How obtained                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `person-name-hard-negatives.md`                 | Six synthetic false `person-name` and keeping the person-name (FIO) rule | by hand from the offline `recall-oss.test.ts` run                                   |
| `recall-pi.md`                                  | Recall and precision of Pi and `oss` on the labeled `recall-v1` corpus   | by hand from `pnpm --filter @codescan/e2e recall:live` output                       |
| `scanner-comparison.md`                         | The `oss` stream vs gitleaks and trufflehog on the `recall-v1` corpus    | by hand from `pnpm --filter @codescan/e2e recall:compare` output, checked in a test |
| `direct-vs-pi.md`, `direct-model-throughput.md` | Direct model call vs Pi (ADR 0019, 0021)                                 | direct-call and throughput measurements                                             |
| `classifier-gate.md`                            | Classifier before Pi: filtering, injection, price (ADR 0028)             | measurements on synthetic corpora                                                   |
| `ci-quality-gates.md`                           | Per-package coverage and the mutation pilot                              | `pnpm coverage`, `pnpm mutation`                                                    |

Rules: a new measurement — a separate file with date, detector version and
model, numbers and limitations; an outdated measurement is not rewritten, but
extended with a new section.
