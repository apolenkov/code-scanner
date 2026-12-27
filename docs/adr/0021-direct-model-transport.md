# 0021. Direct call of the configured model instead of the Pi process: measured, not adopting

- Status: accepted
- Date: 2026-10-06
- Superseded: —

Continues ADR 0019 (which stands: Pi stays). The decision: the direct
transport is measured and does not enter the product.

The measurement stand is not in the repository; measurements are reproducible
only from Git history.

## Context

The ADR 0019 and gate measurements ([evidence](../evidence/classifier-gate.md))
compared Pi and the direct request sequentially and at `thinking low`. Scan
time also depends on concurrency and `thinking`, so the measurement was
repeated at the product concurrency of 4
([evidence](../evidence/direct-model-throughput.md)). In the product Pi runs
with `--no-tools --no-skills --no-session` and serves as pure transport: a
process plus about 518 input tokens of system prompt per call.

## Measurement (concurrency 4, 100 files, seed 2301, 5–6 counted runs)

| Arm                      | Wall, s | Input tokens | Output tokens |
| ------------------------ | ------: | -----------: | ------------: |
| Pi, thinking low (today) |    28.1 |       42 132 |        22 004 |
| Pi, thinking off         |    13.1 |       41 652 |         5 725 |
| Direct 27B, low          |    26.1 |       31 872 |        21 980 |
| Direct 27B, off          |    10.9 |       31 312 |         7 707 |

What was measured:

- Transport at equal `thinking low`: −7 % time in the first measurement (28.1
  vs 26.1 s), −15 % in the second (medians 28.7 and 24.3 s), −25 % input
  tokens.
- `thinking off` on the Pi path: ×2.1 on time (28.1 vs 13.1 s) and 3.8× fewer
  output tokens. No transport replacement is needed for that.
- Concurrency 4 was the product default at the time of this measurement;
  the current `DEFAULT_PI_CONCURRENCY` is 8.
- The Kev gate: 33 s over 100 files, dearer than the review itself; the
  two-model cascade was never built: the skill returns no confidence.

Recall sensitive: Pi low has no misses (0 of about 520 checks over 13 runs),
the direct variants about 5 of about 1080. All observed sensitive misses sit
on the direct path, on different files. The difference is not significant
(p about 0.14), equality is not proven.

A full request-parity check: Pi puts a system message in the request (1766
characters) and wraps the skill in `<skill name location>`; this was captured
with an intercept on a local server. A direct request with the same system and
the same wrapper (42 092 input tokens vs Pi's 42 132) did not remove the
misses: 0.975 in two runs out of seven (`svc-config-001.py`,
`svc-config-028.yaml`). In that run neither the system-only variant without
the wrapper, nor the variant without either, produced misses. Conclusion: the
system prompt is not the cause, the misses are
stochastic. This is an expensive check; repeating it is unnecessary.

## Decision

**Direct transport is not implemented in the product.** Reasons:

- The gain at equal thinking is small: −7…−15 % time and −25 % input tokens.
- All observed sensitive misses are on the direct path (0/520 on Pi vs about
  5/1080); the difference is not significant, equality unproven. In a secret
  scanner, 15 % of speed is not bought with an unverified miss.
- The main lever (`thinking off`, ×2.1) needs no transport replacement.
- The product must not carry a second transport unreachable from the CLI.

The implementation (a direct-call adapter, tests, the `detector-pi-agent`
spec delta) is kept in closed history and comes back with one cherry-pick if a
differential run ever shows parity.

Next step: `thinking off` on the Pi path with a differential run on real
repositories.

## Limitations

The corpus is synthetic, recall near 1.00 for every arm, no discriminating
power; there is no labeled corpus with real misses. The Pi-low-vs-Pi-low base
noise is unmeasured. Concurrency above 4 and key limits were not measured.
