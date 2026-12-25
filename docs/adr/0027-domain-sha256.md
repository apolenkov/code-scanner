# 0027. Own SHA-256 in the domain

- Status: accepted
- Date: 2026-12-06
- Superseded: —

## Context

The `packages/core/src/domain` layer imports no Node built-in modules: a rule
in `eslint-config/boundaries.ts` forbids them so the domain builds without
adapters. The domain and the application layer need SHA-256 of short strings:
the stable finding id (`stableFindingId`: path, kind, line, detector), the
stream configuration hash, cache keys. The call is synchronous and happens
inside pure functions.

## Decision

`packages/core/src/domain/sha256.ts` implements SHA-256 per FIPS 180-4 in
TypeScript, 220 lines. Only short strings go in. File contents are hashed in
the infrastructure layer via `node:crypto` (`file-source.adapter.ts`).

## Alternatives

- Allow `node:crypto` in the domain. Refused: the domain stops building
  without Node, and the boundary rule gains an exception.
- A hashing port passed into domain functions. Not done: hashing would become
  a parameter of `stableFindingId` and six more calling modules in
  `core/application`, `detectors` and the CLI. The decision can be revisited
  once the call sites grow.

## Consequences

- Matching `node:crypto` is tested: fixed vectors in `domain/sha256.test.ts`
  and a comparison over 160 generated strings in
  `infrastructure/sha256-parity.test.ts`.
- The implementation is unfit for large data: every schedule step and every
  round allocate new arrays.
