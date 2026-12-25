# The `oss` stream compared with gitleaks and trufflehog standing alone

Measurement of 2026-12-06 on the `recall-v1` corpus. It answers what the `oss`
stream adds to gitleaks, which it is built on, and how it looks next to
trufflehog. Any reader gets the same numbers with one command.

## How to repeat

```text
pnpm --filter @codescan/e2e recall:compare
```

`gitleaks` and `trufflehog` must be in `PATH`. The measurement is not part of
CI (like `recall:live`). The command builds the corpus with seed `recall-v1`,
reads it four times, prints the tables below and checks two things: the second
run's numbers equal the first run's, and the table rows for `credential-secret`
match this page. Runtime is not part of the check. Measured on macOS (Apple
Silicon) with gitleaks 8.30.1 and trufflehog 3.100.1.

## Measurement conditions

- All four runs read the same corpus working directory. For trufflehog the
  `.git` directory is excluded: without the exclusion it reads that too.
  gitleaks 8.30.1 in `dir` mode skips `.git` on its own; a secret stored only
  there it does not find.
- Both tools run with default settings, no configuration file. trufflehog runs
  with `--no-verification`: no token checks over the network.
- The second gitleaks run goes with `--max-archive-depth 3`, so the archive
  difference is not explained by one forgotten flag.
- The labels and the matching rule are the same as in the corpus's other
  measurements (label path, kind, line intersection). The tools do not know
  kinds; their hits count as `credential-secret` findings. A file inside an
  archive, which gitleaks names `archive.zip!file`, is credited to the archive
  itself: the label sits on it.
- The `oss` stream runs exactly as in the offline gate `recall-oss.test.ts`:
  gitleaks with default rules plus two project rules (internal domains and
  confidentiality markers) over a prepared copy of the files, plus the
  person-name parsing pool. The stream runs only `gitleaks dir`; it does not
  read commit history.

## Command output

```text
corpus recall-v1: 119 positive labels, 30 hard-negatives, 25 clean files
versions: gitleaks 8.30.1, trufflehog 3.100.1

### Kind credential-secret

| run | TP | FN | FP | recall | precision | FP in clean files | hard-neg hits | no line | seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gitleaks 8.30.1, defaults | 31 | 12 | 0 | 0.7209 | 1 | 0 | 0 / 30 | 0 | 0.228 |
| gitleaks 8.30.1, archives unpacked (depth 3) | 32 | 11 | 0 | 0.7442 | 1 | 0 | 0 / 30 | 0 | 0.229 |
| trufflehog 3.100.1, no verification | 18 | 25 | 0 | 0.4186 | 1 | 0 | 0 / 30 | 0 | 0.544 |
| Code Scanner oss stream | 34 | 9 | 0 | 0.7907 | 1 | 0 | 7 / 30 | 0 | 0.691 |

### Other kinds (only the oss stream looks for them)

| kind | TP | FN | FP | recall | precision | found / expected from oss |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| confidentiality-marker | 14 | 0 | 1 | 1 | 0.9333 | 14 / 14 |
| corporate-sensitive | 0 | 12 | 0 | 0 | - | - |
| internal-domain | 12 | 0 | 0 | 1 | 1 | 12 / 12 |
| person-name | 20 | 4 | 6 | 0.8333 | 0.7692 | 20 / 20 |
| personal-data | 0 | 14 | 0 | 0 | - | - |

### Cases of kind credential-secret where the runs differ

- gitleaks 8.30.1, defaults: found only by oss: axis-archive-docx.0, axis-archive-zip.0, axis-binary.0; found only by this run: none
- gitleaks 8.30.1, archives unpacked (depth 3): found only by oss: axis-archive-docx.0, axis-binary.0; found only by this run: none
- trufflehog 3.100.1, no verification: found only by oss: axis-archive-docx.0, axis-archive-zip.0, axis-binary-neutral.0, axis-binary.0, axis-large-log.0, axis-long-config.0, axis-tail-secret.0, axis-windowed.1, cred-app-json.1, cred-app-properties.1, cred-auth-ts.0, cred-auth-ts.1, cred-billing-py.1, cred-bootstrap-sh.0, cred-deploy-env.0, cred-keys-md.0, cred-main-tf.0, cred-service-yaml.0, cred-session-env.0, cred-signing-ts.0, cred-tls-yaml.0; found only by this run: cred-connect-py.0, cred-connect-py.1, cred-db-properties.0, cred-fetch-sh.0, cred-runbook-md.1
```

The `hard-neg hits` column of the first table counts how many of the 30 hard
negative labels a run fired on (labels of all kinds, not only secrets). The
`found / expected from oss` column of the second table shows how many findings
the corpus demands from the `oss` stream specifically. A dash means the kind is
not expected from it.

## What follows

- **Secrets.** The `oss` stream found 34 of 43 secrets (recall 0.79), default
  gitleaks 31 (0.72), gitleaks with archive unpacking 32 (0.74), trufflehog 18
  (0.42). No run has false positives on secrets.
- **Where `oss`'s three extra cases come from.** They are `axis-archive-zip.0`,
  `axis-archive-docx.0` and `axis-binary.0`: archives and a binary file.
  gitleaks picks the unpacker by file name and skips some extensions. The
  stream runs it over a copy where `.docx`, `.xlsx` and `.jar` are named `.zip`
  and `.bin` and similar files are named as text
  (`packages/detectors/src/oss/gitleaks-stage/gitleaks-stage-names.ts`). The
  `--max-archive-depth 3` flag covers only zip: the docx and the binary file
  stay missed. There is no secret on this corpus that gitleaks finds and `oss`
  misses.
- **Where trufflehog is better.** On recall trufflehog is weaker, but it finds
  five cases `oss` does not have: `cred-connect-py.0`, `cred-connect-py.1`,
  `cred-db-properties.0`, `cred-fetch-sh.0` and `cred-runbook-md.1`. In
  `packages/e2e/src/recall/oss-baseline.json` all five are recorded as
  not found: these are known stream misses, not a new discovery. Why trufflehog
  missed the other secrets is explained in the section below.
- **The other kinds.** gitleaks and trufflehog do not look for them. The `oss`
  stream finds all internal domains (12 of 12), all confidentiality markers
  (14 of 14) and 20 of the 20 person names the corpus demands from it. The
  `personal-data` and `corporate-sensitive` kinds are expected from the Pi
  stream; `oss` has zero findings there by design (Pi measurement:
  [recall-pi.md](recall-pi.md)).
- **The price of the other kinds.** Six false positives on person names
  (precision 0.77) and one on a marker. Together that is 7 of the 30 hard
  negative labels. gitleaks and trufflehog have 0 of 30 because they do not
  look for these kinds.
- **Time.** One run over 128 files and about 2 MB took 0.2 s for gitleaks, 0.5 s
  for trufflehog and 0.7 s for the `oss` stream. That is not a scaling
  conclusion, just a reference: one run on one machine.

## Why trufflehog finds less

trufflehog missed 25 of 43 secrets. The `oss` stream found 21 of those (the
list is in the differences section above). The causes were verified on separate
small files with the same corpus values:

| Secret shape in the corpus                    | Cases | What the check showed                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS key id (`AKIA…`), no secret key nearby    |    11 | trufflehog reports AWS only for a pair: id and secret key adjacent. It skips the lone id; a pair is found. gitleaks reports the lone id with the `aws-access-token` rule.                                                                                                                                                                   |
| a private key between `BEGIN` and `END` lines |     4 | trufflehog parses the key. The corpus puts synthetic text there that does not parse as a key, and trufflehog skips it. It finds real RSA, EC and PKCS8 keys. gitleaks finds it by marker lines with the `private-key` rule.                                                                                                                 |
| a 40-character string in a settings field     |     3 | trufflehog has no general rule for a secret in a field. In one of the three cases (`cred-billing-py.1`) it sees the string, but elsewhere: it sits in its AWS finding as the secret half of a pair, and the finding binds to the id's line (6 instead of 9). Line matching counts this as a miss. gitleaks finds it with `generic-api-key`. |
| a JWT with an HMAC signature (HS256)          |     2 | trufflehog does not report HMAC-signed JWTs: checked on separately built HS256, HS384 and HS512 tokens. It reports RSA-signed JWTs even without network checks. gitleaks finds it with the `jwt` rule.                                                                                                                                      |
| a Slack token                                 |     1 | trufflehog finds the token but files it under filtered unverified findings and hides it by default. With `--results=verified,unverified,unknown,filtered_unverified` it is visible.                                                                                                                                                         |

The AWS-id cause was verified on a text file. In four of the eleven cases the
secret sits in an archive or a binary file, and how trufflehog reads those could
also have affected the miss. Not checked separately.

trufflehog's detector selection would not close this gap: all are on by
default. The corpus leaves trufflehog's structural checks (the AWS key pair,
private-key parsing) almost nothing to work with. No secret key sits next to the
AWS id (a pair formed only in `services/billing/settings.py`). The private keys
are synthetic and do not parse. On real secrets these checks could work.

Two JWT-with-HMAC cases and two in-field-string cases do not depend on the
synthetic secrets' shape: trufflehog would miss them in real repositories too.
The 0.42 recall belongs to this corpus and does not rate trufflehog on real
repositories: the corpus was written for regexes, as gitleaks and the `oss`
stream use.

## Limitations

- The corpus is synthetic and written for regexes; it holds 43 secrets. The
  three-case difference is not statistics, it is a list of the reasons the
  results differ.
- The corpus and the `oss` stream have one author. The corpus axes (archives,
  encodings, binary files) were chosen around what the stream can check. There
  is no independent corpus, and no measurement on real repositories.
- Both tools ran with default settings. Custom gitleaks rules could close part
  of the gap. trufflehog's detectors are all on by default: the causes of its
  misses are in the section "Why trufflehog finds less".
- Versions are pinned. Other tool versions give other numbers, which is why the
  command prints versions and checks rows against this page.
- The `oss` stream is built on `gitleaks`, so part of the overlap with it is
  expected. `trufflehog` is not used in the stream.
- The Pi stream (a language model) is not part of the measurement.
