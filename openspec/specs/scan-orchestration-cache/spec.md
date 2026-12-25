# scan-orchestration-cache Specification

## Purpose

This spec describes reusing stream results from the cache. It is split out of
`scan-orchestration`; the shared domain requirements live there.

## Requirements

### Requirement: Result reuse from the cache

The cache key MUST include the content's SHA-256, `detectorVersion` and the hash of the
stream configuration. When the key matches, the system MUST return the saved findings
without calling the detector again. The `--no-cache` flag disables both reading and
writing. The cache stores normalized and masked findings, so with `--reveal` it MUST be
bypassed completely: neither reading nor writing. The implementation SHOULD substitute the
cache with an empty store.

#### Scenario: --reveal bypasses the cache

- GIVEN a run with masked findings already cached
- WHEN `scan --reveal`
- THEN the store is neither read nor written (the check shows 0 get/set
  calls), and excerpts come out unmasked.

### Requirement: Paths and id recomputed on cache read

When reading from the cache, the system MUST recompute `paths` and `id` for the current
group of identical files; entries are stored separately per detector, before finding
merge. Cache entries MUST carry a wrapper version; a version bump MUST make incompatible
entries cache misses without reading their content. `laya` stream entries from older
versions stay in the cache as dead weight: the key includes the detector id, the stream no
longer runs, and they are never read.

#### Scenario: An old empty cache result is re-checked

- GIVEN an old envelope v1 with an empty finding list for a file content
- WHEN the current version scans the same file and gets only invalid findings
- THEN the old result becomes a miss, the detector starts, and the stream ends with the
  `finding-invalid` error; a new envelope v4 with `[]` stays a valid clean result.

### Requirement: chmod failure on an existing cache directory

Writing the cache to disk MUST NOT fail when the permissions of an already existing cache directory
(`chmod 0700`) cannot be changed because of EPERM or EACCES (the directory is in someone
else's or a shared place): entries stay `0600`, other errors MUST propagate. In a
command-line run the system MUST tell the operator once per store per run about the skipped
`chmod`, as a warning (directory and error code, no file content).

#### Scenario: A repeat run with no changes

- GIVEN a successful run and an unchanged corpus
- WHEN scan runs again
- THEN the detectors are not called, and the results match.

#### Scenario: The cache directory cannot be set to 0700

- GIVEN `cacheDir` points at a directory whose permissions the process cannot change (EPERM)
- WHEN the cache is written to disk
- THEN the cache entries are created, `.gitignore` is in place, and the flush did not end with an error.

#### Scenario: The operator sees a skipped chmod of the cache directory

- GIVEN the cache directory is in someone else's place, and `chmod 0700` gives EPERM or EACCES
- WHEN the cache is written to disk
- THEN the flush completes successfully, and the operator gets one warning with the directory
  path and the error code.

### Requirement: Cache for a stream whose result depends on file names

A detector whose result depends not only on the text but also on the file names MUST
declare it. Such a detector MUST receive all paths of the identical-files group, and the
cache key of its result MUST include those paths. For other detectors the cache key MUST
NOT depend on the paths.

#### Scenario: A file copy changes the key only for the name-dependent one

- **GIVEN** a run checked `a.txt`, and the results of two detectors — a name-dependent one and a plain one — are in the cache
- **WHEN** a repeat run sees `a.txt` and its copy `b.txt`
- **THEN** the name-dependent detector was called again and got both paths, and the plain one came from the cache.
