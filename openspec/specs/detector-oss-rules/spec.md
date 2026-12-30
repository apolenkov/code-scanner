# detector-oss-rules Specification

## Purpose

This spec describes the `oss` stream: gitleaks checks over the git-tracked set, corporate
domains and markers, and the hygiene of intermediate artifacts.

Neighboring capabilities in the same domain: `detector-oss-rules-fio`,
`detector-oss-rules-archives`, `detector-oss-rules-runtime`.

## Requirements

### Requirement: gitleaks over the git-tracked set

The `oss` detector MUST run `gitleaks dir <target> --report-format json` with a corp-TOML
config over a private copy of the git-tracked set, and intersect the result with the
git-tracked set — findings outside tracked files MUST be dropped. A file that the read
pipeline decodes (size within `--max-file-bytes`, not binary, UTF-8 or cp1251) MUST lie in
the private copy as text decoded to UTF-8 — the same text the other streams get.

#### Scenario: A finding in an untracked file is dropped

- GIVEN gitleaks returned a finding in `tmp.env`, which is not in git ls-files
- WHEN normalization runs
- THEN the finding is absent from the result.

#### Scenario: A cp1251 file with a secrecy marking

- GIVEN the tracked file `sql/pkg.pkb` in cp1251, whose third line is the Russian
  comment `Для служебного пользования` ("for official use only")
- WHEN a scan with the `oss` stream
- THEN the result has a `confidentiality-marker` finding with the rule
  `corp-confidentiality-marker`, the path `sql/pkg.pkb` and `startLine: 3`.

#### Scenario: A UTF-8 file is checked as before

- GIVEN a tracked file in UTF-8 with BOM and CRLF line breaks, carrying the Russian
  marker `конфиденциально` ("confidential") on line 2 and a key on line 4
- WHEN a scan with the `oss` stream
- THEN the `confidentiality-marker` (`startLine: 2`) and
  `credential-secret` (`startLine: 4`) findings are present, as before the change.

#### Scenario: Two files with one text under different names

- GIVEN the tracked files `app.browser.js` and `server.js` share one text with a secret
- WHEN a scan with the `oss` stream
- THEN both paths are in the `credential-secret` finding

### Requirement: Line breaks are preserved in the copy

Line breaks are preserved there, so gitleaks finding line numbers match the source file. A
file that the read pipeline skips (`size`, `binary`, `encoding`) MUST be copied with its
original bytes: gitleaks stays the only stream that checks such files.

#### Scenario: An unread file is copied with its original bytes

- GIVEN the repository has a text file, plus a binary file and a file in an unreadable
  encoding
- WHEN the `oss` stream prepares the copy for gitleaks
- THEN the text keeps its line breaks and the finding line numbers, and the other two
  are copied with their original bytes.

### Requirement: Generating Corp-TOML from the config

Corp-TOML MUST be generated from the run config: `extend.useDefault` plus `[[rules]]` for
internal-domain (seed domains plus those from `--domains-file`) and confidentiality-marker
(`коммерческая тайна` ("trade secret"), `конфиденциально` ("confidential"), "internal use
only", "do not distribute", …). In the private copy only the file name MAY change
(content, modes and file-system checks stay as before): gitleaks picks the unpacker and
applies the allowlist by name.

#### Scenario: Unicode domain labels

- GIVEN a configured domain with Unicode labels
- WHEN the domain or a subdomain occurs in a URL or with a port
- THEN the rule MUST recognize it case-insensitively without matching part of a longer label
  in the same script. A name joined to another script or a digit (`корп.рф1`, `яcorp.example`) MAY match:
  a spare finding is safer than a missed host.

#### Scenario: Decorated and adjacent confidentiality marks

- GIVEN default marks in Markdown, file names or escaped strings
- WHEN Gitleaks checks the text
- THEN a mark MAY start anywhere and MUST end before a character other than a letter or
  combining mark, or at the end of the text. A shared separator MUST preserve both marks.
  The defaults include `trade secrets` and all Russian grammatical cases of
  `конфиденциальный характер` and `конфиденциальная информация` (for example,
  `конфиденциального характера`, `конфиденциальной информации`, `конфиденциальной информацией`).
  The noun `конфиденциальность` and its cases do not count.

#### Scenario: Adjacent custom confidentiality marks

- GIVEN configured marks beginning with punctuation or sharing a separator, including repeated marks
- WHEN Gitleaks checks the text
- THEN every complete mark MUST be reported once with its own line span; the same Unicode
  ending boundary applies, so neither a letter nor a combining mark can complete the boundary.
  Prefer the longer valid mark at a shared start.

#### Scenario: Corp-TOML rules come from the run config

- GIVEN internal domains (`--domains-file`) over the seed (northwind.example,
  contoso.example, fabrikam.example) and confidentiality markers are set
- WHEN the `oss` stream builds the gitleaks config
- THEN it has `useDefault = true` and one rule for the domains and one for the markers; an
  empty list creates no rule for it.

### Requirement: A double copy for a file with an archive-like name

If a copy name looks like an archive (see "Archives in gitleaks and unpack-bomb
protection"), gitleaks reads it only as an archive. Such a file MUST lie in the private copy
twice: under that name with its original bytes, without re-encoding, and as a second copy
under a name that does not look like an archive — as decoded text, or as original bytes if
the file does not decode. This applies to files of any size.

#### Scenario: Text under an archive-like name

- GIVEN the tracked files `app.browser.js`, `user.zipcode.ts` and `build.target.json` carry a secret, including in cp1251 and above `--max-file-bytes`
- WHEN a scan with the `oss` stream
- THEN each has a `credential-secret` finding with its path

### Requirement: Second copy placement and rename rules

The second copy MUST lie where no tracked path can land, and its findings MUST be attributed
to the tracked path. Files `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`, `.whl`,
`.nupkg` MUST get the suffix `.zip`, the file `.tgz` MUST get the name `.tar.gz`, and files
`.bin`, `.pdb`, `.gltf`, `.svg` of up to and including 1 MiB MUST get the suffix
`.codescan.txt`. Images, fonts, `.dll` and non-archive files above 1 MiB MUST NOT be
renamed.

#### Scenario: A renamed copy reports the finding under the original path

- GIVEN the repository has a `.docx`, a `.tgz`, a small `.bin`, a `.bin` above 1 MiB and an
  image
- WHEN the `oss` stream prepares the copy for gitleaks
- THEN in the copy they are named with `.zip`, `.tar.gz` and `.codescan.txt`, the big `.bin`
  and the image keep their names, and the findings are attributed to the original paths.

### Requirement: Finding path restoration and name collisions

The finding path MUST be restored to the tracked name; two tracked paths that take one name
after renaming (`x.docx` and `x.docx.zip`) MUST count as a collision with the diagnostic
`oss-gitleaks-stage-collision`.

```text
Recall boundary: gitleaks 8.30.1 skips, by default, paths from a global allowlist by extension (raster images `.png`, `.jpg`, `.gif`, fonts `.woff`, `.woff2`, `.ttf`, `.pdf`, `.exe` and others) and any file whose first bytes give an `application` type signature (PE `MZ`, ELF, zip, gzip and the like), regardless of name and content; it does not claim `.rar`.
```

```text
`oss` does not check such files.
```

```text
The gitleaks config is not changed; an allowlist extension in a name is bypassed only by renaming the private copy, and renaming does not bypass an `application` type signature, so a real `.dll` (always with `MZ`) is not renamed and not checked.
```

```text
A NUL byte by itself does not stop the check.
```

```text
Files `.bin`, `.pdb`, `.gltf`, `.svg` up to 1 MiB without such a signature, and containers `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`, `.whl`, `.nupkg`, `.tgz`, are checked thanks to the rename in the private copy.
```

```text
Raster images and fonts are not renamed, so they are not checked; vector `.svg` up to 1 MiB is checked after renaming.
```

```text
Also unchecked are archives deeper than 2 (the result is kept, and the diagnostic `oss-gitleaks-incomplete` points at this) and non-archive files above 1 MiB with an allowlist extension.
```

```text
A broken or encrypted container (not a zip) is skipped silently.
```

#### Scenario: A binary file is still checked by gitleaks

- GIVEN the tracked file `blob.dat` has a zero byte in its first 8 KiB and an ASCII line with the secret `AKIA…`
- WHEN a scan with the `oss` stream
- THEN the file is not decoded and not checked by the text streams, but gitleaks gets its original bytes: the result has a `credential-secret` finding for this path

#### Scenario: A file with a gitleaks allowlist extension is not checked

- GIVEN the tracked file `doc.pdf` has an ASCII line with the secret `AKIA…`
- WHEN a scan with the `oss` stream
- THEN there is no `credential-secret` finding for this path, and this is a known recall boundary, not a pipeline defect

#### Scenario: A binary file with the .bin extension is checked through renaming

- GIVEN the tracked file `blob.bin`, up to 1 MiB, without an `application` type signature at its start, with an ASCII line carrying the secret `AKIA…`
- WHEN a scan with the `oss` stream
- THEN the result has a `credential-secret` finding with the path `blob.bin`

#### Scenario: A file with an application signature is not checked under any name

- GIVEN the tracked file `lib.bin` starts with `MZ` and has an ASCII line with the secret `AKIA…`
- WHEN a scan with the `oss` stream
- THEN there is no `credential-secret` finding for this path, and this is a known recall boundary: renaming does not bypass the signature

#### Scenario: A docx container is checked through renaming

- GIVEN the tracked file `docs/x.docx` (a zip) has a secret word in `word/document.xml`
- WHEN a scan with the `oss` stream
- THEN the result has a finding with the path `docs/x.docx`, not `docs/x.docx.zip`

#### Scenario: A compressed file without zero bytes

- GIVEN the tracked file `bundle.br` has a secret inside, and its compressed bytes contain no zeros
- WHEN a scan with the `oss` stream
- THEN the secret is found and attributed to `bundle.br`

### Requirement: Separation of duties inside the OSS stream

Inside the `oss` stream Gitleaks MUST check `credential-secret`, `internal-domain` and
`confidentiality-marker`; regular expressions MUST check `person-name`. The two checks
must not have duplicated rules. Other streams (`agw` and `pi`) may independently find
findings of the same kinds; matches between streams are merged by the shared finding-model
rules.

#### Scenario: No duplicates on one span

- GIVEN `oss` and `pi` found the same internal domain on the same line range
- WHEN the results merge
- THEN one `internal-domain` finding stays with both sources in
  `detectors`.

### Requirement: The repository does not suppress its own findings

The scanned repository is untrusted: it MUST NOT hide gitleaks findings. The detector MUST
run gitleaks with `--ignore-gitleaks-allow` and MUST lay tracked files into a subdirectory
of the scan root so that the repository's `.gitleaksignore` never lands in the gitleaks
source root. Suppression is allowed only from the trusted `--config`.

#### Scenario: .gitleaksignore and gitleaks:allow do not hide findings

- GIVEN a tracked `.gitleaksignore` with a finding fingerprint, and a line with a
  `gitleaks:allow` comment
- WHEN the `oss` stream runs
- THEN both findings are in the result.

### Requirement: One engine's failure does not hide the other's findings

If in the `oss` stream one engine finished and the other ended with an error, the detector MUST return the finished engine's findings to the report reader together with the error and its code. The file MUST get the verdict `error`. Such a result MUST NOT be written to cache or count as checked on resume.

#### Scenario: A secret and a person-name deadline in one file

- **GIVEN** Gitleaks found a secret in the file, and the file's person-name (FIO) task passed its deadline or the worker died
- **WHEN** scan
- **THEN** the secret finding is in the report, the file is `error` with the code `oss-fio-timeout` or `oss-fio-worker`, exit code `1`.

#### Scenario: A person name and a Gitleaks failure

- **GIVEN** the person-name check found a name, and the Gitleaks run ended with an error
- **WHEN** scan
- **THEN** the `person-name` finding is in the report, the file is `error` with the Gitleaks error code.

### Requirement: Findings across all paths of identical files

Gitleaks 8.30.1 by default does not read some paths by name, for example `package-lock.json` and everything under `node_modules/`. When it reads at least one path of a group of identical files, its findings MUST enter the group's result regardless of which path comes first and which run filled the cache. A file whose every path gitleaks does not read is not checked by it.

#### Scenario: A skipped name comes first

- **GIVEN** `package-lock.json` and `zeta.json` share one text with a secret
- **WHEN** `scan` with the `oss` stream
- **THEN** there is a finding with both paths, exit code `1`.

#### Scenario: The cache was filled by the skipped name

- **GIVEN** a run saw only `package-lock.json` with a secret
- **WHEN** the next run with the same cache sees `zeta.json` with the same text, alone or together with `package-lock.json`
- **THEN** the secret is found.

### Requirement: An ERR line in the gitleaks log means an incomplete check

Any ERR-level line in the gitleaks log MUST mean that part of the input was not checked. If
the line names a staged path, the `oss-gitleaks-incomplete` error MUST go to that path: for
the archive entry `x.tar.gz!big.zip` it is the outer archive `x.tar.gz`, for a plain file
the file itself. Findings obtained before the error MUST be kept. The result MUST NOT be
cached. Other files MUST stay checked and MUST NOT get the `oss-gitleaks-incomplete`
diagnostic.

#### Scenario: A nested archive larger than the file limit

- **GIVEN** the log has `ERR could not copy archive file path=repo/x.tar.gz!big.zip`, and the run has `x.tar.gz`, `other.zip` and `plain.txt`
- **WHEN** a scan with no findings
- **THEN** `x.tar.gz` is `error` with the code `oss-gitleaks-incomplete`, `other.zip` and `plain.txt` are `ok`, the diagnostic is only on `x.tar.gz`, exit code `3`

#### Scenario: ERR names a plain file

- **GIVEN** an ERR line names the staged path `src/a.ts`
- **WHEN** a scan with no findings
- **THEN** `src/a.ts` is `error` with the code `oss-gitleaks-incomplete`, the other files have no error, exit code `3`

### Requirement: ERR without a path, and archive depth

If an ERR line names no staged path, the path cannot be parsed or fits several files, every
archive file of the run MUST get the error, and if there are no archives — every file of the
run. A WRN line about archive depth MUST NOT produce this error.

#### Scenario: ERR without a file name

- **GIVEN** the log has an ERR line without `path=`
- **WHEN** a scan with no findings
- **THEN** every archive of the run is `error` with the code `oss-gitleaks-incomplete`, exit
  code `3`
