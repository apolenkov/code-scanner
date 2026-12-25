# 0004. The AGW chunk is bounded by the field limit, not tokens

- Status: accepted
- Date: 2026-09-29
- Superseded: —

## Context

The AGW service's `text` field has a 10 000-character limit. There was
concern about a hidden token limit (around 10 000) that would silently leave
the tail of dense text (Cyrillic, base64, ideographs) unchecked. Measurement:
texts 9 990 characters long in eight fillings (up to 29 186 UTF-8 bytes) with
fictional person names at the start, middle and end; all were found.

## Decision

Chunk size is set by the field's character limit (`AGW_CHUNK_CHARS`); no
token budget is introduced for AGW. Laya counts tokens exactly: it compares
`usage.input_tokens` and splits the range that hit the context limit.

## Alternatives

Estimate tokens up front and split the chunk by a budget: rejected — the
measurement showed no hidden limit, and estimation would add inaccuracy and
extra requests.

## Consequences

- The live dense-text check is part of the canary
  (`packages/e2e/src/live-canary.test.ts`).
- Small-file packing (ADR 0005) plans batches by the same limit.
