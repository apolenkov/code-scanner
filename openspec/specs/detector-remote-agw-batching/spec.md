# detector-remote-agw-batching Specification

## Purpose

This spec describes splitting large files into chunks and packing small files into one AGW
request. It is split out of `detector-remote-agw`; the shared domain requirements live
there.

## Requirements

### Requirement: Chunking large files

Text longer than `AGW_CHUNK_CHARS` MUST be split into chunks. The limit is 10 000 UTF-16
units. The service caps the `text` field at 10 000 characters and counts them in code
points; counting in UTF-16 units is no softer (measured: 10 000 characters are accepted,
10 001 are rejected; a prefix of 10 000 code points that is 10 040 UTF-16 units long is
accepted). The consumer is the AGW service: it rejects a chunk longer than the limit with
HTTP 400, and the file stays unchecked.

#### Scenario: A long file goes out in parts no longer than the limit

- GIVEN a file longer than 10 000 UTF-16 units
- WHEN the `agw` stream checks it
- THEN every request is no longer than `AGW_CHUNK_CHARS`, and the finding line numbers
  refer to the whole file.

### Requirement: Rules for splitting text into chunks

The split MUST keep all rules:

- every chunk is no longer than `AGW_CHUNK_CHARS` UTF-16 units;
- a line no longer than the limit (without the line-break character) MUST fall whole into at least one chunk; splitting inside a line MUST apply only to a line longer than the limit;
- a chunk boundary MUST NOT break a surrogate pair;
- the chunks MUST cover the whole text without gaps and go in ascending offset order.

#### Scenario: A line longer than the limit is split inside the line

- GIVEN text of 30 short lines, one line of 25 000 ASCII characters and 5 short
  lines
- WHEN splitting runs
- THEN every chunk is no longer than 10 000 UTF-16 units; the chunks cover
  the whole text; the long line is split inside the line, and its
  neighboring segments overlap by at least 1 000 units.

#### Scenario: A cut does not break a surrogate pair

- GIVEN a line longer than the limit whose cut point falls between the halves
  of a surrogate pair (an emoji)
- WHEN splitting runs
- THEN no chunk starts with the low half or ends with the high half of a
  pair; the text is covered fully.

#### Scenario: A line shorter than the limit is not split and adds no extra chunk

- GIVEN text of 30 short lines, one line of 9 500 characters and 5 short lines
- WHEN splitting runs
- THEN the 9 500-character line lies whole in one chunk; no chunk lies fully
  inside the previous one; there are exactly two chunks.

### Requirement: Overlap between neighboring chunks

The split MUST keep all rules:

- every next chunk MUST start and end later than the previous one: a chunk lying wholly inside the previous one MUST NOT be sent;
- an entity inside one line, no longer than 1 000 UTF-16 units, MUST fall whole into at least one chunk, including at a seam inside a long line. For this, neighboring chunks overlap by roughly 1 000 units (`AGW_CHUNK_OVERLAP_CHARS`).

Findings at the seams MUST be merged by the shared rules.

#### Scenario: An entity at the seam

- GIVEN a file above 10 000 characters, with a person name at the boundary of
  the first 10 000 characters
- WHEN scan
- THEN the finding is found exactly once.

#### Scenario: An entity at a seam inside a long line

- GIVEN a line of 25 000 characters where a person name crosses the cut point
  between segments; a stubbed `fetch` returns this name in the mapping of
  every chunk that contains it
- WHEN scan (the detector and finding merging)
- THEN the finding is found exactly once, and its line range points at the
  long line.

### Requirement: Finding an entity at a chunk boundary

An entity at a chunk boundary MUST be detected (a fixture is required).

#### Scenario: An entity at the seam between parts is found

- GIVEN a name in the file lands on the boundary of two parts
- WHEN the `agw` stream checks the file
- THEN the name is fully visible in the overlap and is found.

### Requirement: Packing small files into one request

The detector MAY accept several small files in one `batching.scanBatch` call and MUST
return one result per file, in input order. The consumer is the orchestrator: a million
one-line files must not give a million requests. The packing MUST keep all rules:

- one request takes only files whose text is non-empty and no longer than `AGW_CHUNK_CHARS`; an empty file still gives `agw-empty-file` without a request, and a file longer than the limit takes the regular chunking path.

#### Scenario: Files share a request, lines return to their files

- GIVEN five files: plain, CRLF, empty, one with astral characters, and one with
  no findings; a stubbed AGW behaves like the real one
- WHEN `scanBatch`
- THEN one request was sent; the results match the per-file ones; the finding
  line numbers refer to their own files; the empty file is `skipped`.

### Requirement: Joining files with a separator

- the files are joined with the separator `\n\n---\n\n` (empty line, marker, empty line); the packed text length in UTF-16 units MUST NOT exceed `AGW_CHUNK_CHARS`, and the set of requests MUST depend only on the file order and texts;
- a batch of one file MUST be sent exactly like a plain file.

#### Scenario: Small files are glued into one request within the limit

- GIVEN several small files
- WHEN the `agw` stream checks them in a batch
- THEN they are joined with the separator `\n\n---\n\n` in list order, the request is no longer
  than the limit, and a one-file batch is sent like a plain file.

### Requirement: Turning offsets into file lines

- an entity offset in the packed text MUST be turned into a file line by the file boundaries in that text; lines are counted by `\n`, as in per-file checking (CRLF and surrogate pairs do not break the count);
- an entity that cannot be attributed to exactly one file (it crosses the separator, lies inside it, or was not found in the text) MUST NOT produce a finding: the files of such a request MUST be re-checked one by one.

#### Scenario: An entity across the separator

- GIVEN a stubbed AGW returns an entity that spans the separator
- WHEN `scanBatch`
- THEN the request files are re-checked one by one, and no finding across the
  boundary was created.

### Requirement: Ambiguous entities in a packed request

- if the entity's original string appears in the packed text more often than its placeholder, and those occurrences lie in different files, then which file AGW actually anonymized is unknown: those files MUST be re-checked one by one, and a finding by guesswork MUST NOT be created.

#### Scenario: The entity string is in two files, replaced in one

- GIVEN the first file has `sha 12345678`, the second has `inn 12345678`; a
  stubbed AGW replaced only the second occurrence in the packed request
- WHEN `scanBatch`
- THEN both files were re-checked one by one; the first has no findings, the
  second has one.

### Requirement: Packed request error handling

- a packed-request error caused by content (for example `agw-submit-rejected`) MUST lead to a per-file re-check of the request files; system errors (`agw-auth`, `agw-verification-required`, `agw-rate-limited`, `agw-server-error`, `agw-deadline`, `agw-fetch-failed`) and signal cancellation MUST NOT lead to a re-check — every file gets the same code: re-running each file would only add load to the service.

#### Scenario: A content refusal and a system error

- GIVEN a packed request was refused with 400
- WHEN `scanBatch`
- THEN every file was checked by its own request
- AND on a 401 for the packed request every file gets `agw-auth`, and there are no
  other requests.

### Requirement: Batch and per-file findings match

- a file's findings in packed mode MUST equal the findings of the same file in per-file mode; the detector version does not change for this.

The separator was checked on the live service: a full person name at the end of one file
and the start of the next does not glue into one entity.

#### Scenario: Batch mode gives the same findings as per-file

- GIVEN the same set of files
- WHEN it is checked in batches and one by one
- THEN each file's findings match.

### Requirement: A late chunk failure does not erase found results

The report reader MUST see the findings of the file's already-checked chunks when the next
chunk's request ended with an error: the detector MUST return them together with the file
error and its code.

#### Scenario: The second chunk was rejected

- **GIVEN** a file of two chunks, the first has an entity, and the second chunk's request ends with an error
- **WHEN** the `agw` stream checks the file
- **THEN** the result is `error` with the second request's code and the first chunk's finding.
