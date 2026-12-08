## Why

Combining line ranges currently allocates multiple arrays and passes the entire cluster as function arguments. Reports can contain many overlapping ranges.

## What Changes

Accumulate the range of a cluster in a single pass. Document which inputs determine a report finding id and how baseline matching differs.

## Impact

Output fields and stored identifiers keep their current meaning.
