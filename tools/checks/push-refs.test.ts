import { expect, test } from "vitest";

import { decidePushRefs, parsePushRefs, type PushRef } from "./push-refs.ts";

const ZERO = "0".repeat(40);
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const TAG_OBJECT = "c".repeat(40);

const branchRef = (sha: string, localRef = "refs/heads/topic"): PushRef => ({
  localRef,
  localSha: sha,
  remoteRef: localRef,
  remoteSha: ZERO,
});

const noTagResolution = (): undefined => undefined;

test("parsePushRefs parses all four fields of every line", () => {
  const parsed = parsePushRefs(
    `refs/heads/topic ${HEAD} refs/heads/topic ${ZERO}\nrefs/heads/main ${HEAD} refs/heads/main ${OTHER}\n`,
  );
  expect(parsed.error).toBeUndefined();
  expect(parsed.refs).toEqual([
    {
      localRef: "refs/heads/topic",
      localSha: HEAD,
      remoteRef: "refs/heads/topic",
      remoteSha: ZERO,
    },
    { localRef: "refs/heads/main", localSha: HEAD, remoteRef: "refs/heads/main", remoteSha: OTHER },
  ]);
});

test("parsePushRefs rejects malformed lines", () => {
  const parsed = parsePushRefs(`refs/heads/topic ${HEAD} refs/heads/topic`);
  expect(parsed.refs).toEqual([]);
  expect(parsed.error).toMatch(/malformed pre-push line/u);
});

test("parsePushRefs returns no refs for empty input", () => {
  expect(parsePushRefs("")).toEqual({ refs: [] });
});

test("a matching branch runs checks", () => {
  expect(decidePushRefs([branchRef(HEAD)], HEAD, noTagResolution)).toEqual({
    kind: "checks",
    targetIsMain: false,
  });
});

test("a matching push to main requests the full set", () => {
  expect(decidePushRefs([branchRef(HEAD, "refs/heads/main")], HEAD, noTagResolution)).toEqual({
    kind: "checks",
    targetIsMain: true,
  });
});

test("a pushed branch SHA different from HEAD rejects with the exact reason", () => {
  const decision = decidePushRefs([branchRef(OTHER)], HEAD, noTagResolution);
  expect(decision.kind).toBe("reject");
  expect(decision.reason).toBe(
    `checked tree is ${HEAD}, pushed commit is ${OTHER}; check out the branch first`,
  );
});

test("one mismatched ref among several rejects the push", () => {
  const decision = decidePushRefs(
    [branchRef(HEAD, "refs/heads/one"), branchRef(OTHER, "refs/heads/two")],
    HEAD,
    noTagResolution,
  );
  expect(decision.kind).toBe("reject");
  expect(decision.reason).toContain(OTHER);
});

test("a deletion-only push needs no checks", () => {
  expect(decidePushRefs([branchRef(ZERO)], HEAD, noTagResolution)).toEqual({
    kind: "deletions-only",
    targetIsMain: false,
  });
});

test("a deletion mixed with a matching branch runs checks", () => {
  expect(
    decidePushRefs(
      [branchRef(ZERO, "refs/heads/old"), branchRef(HEAD, "refs/heads/topic")],
      HEAD,
      noTagResolution,
    ),
  ).toEqual({ kind: "checks", targetIsMain: false });
});

test("tags compare the dereferenced commit", () => {
  const tagRef: PushRef = {
    localRef: "refs/tags/v1",
    localSha: TAG_OBJECT,
    remoteRef: "refs/tags/v1",
    remoteSha: ZERO,
  };
  const dereference = (sha: string) => (sha === TAG_OBJECT ? HEAD : undefined);
  expect(decidePushRefs([tagRef], HEAD, dereference)).toEqual({
    kind: "checks",
    targetIsMain: false,
  });
});

test("a tag on another commit rejects with the commit SHA", () => {
  const tagRef: PushRef = {
    localRef: "refs/tags/v1",
    localSha: TAG_OBJECT,
    remoteRef: "refs/tags/v1",
    remoteSha: ZERO,
  };
  const dereference = (sha: string) => (sha === TAG_OBJECT ? OTHER : undefined);
  const decision = decidePushRefs([tagRef], HEAD, dereference);
  expect(decision.kind).toBe("reject");
  expect(decision.reason).toBe(
    `checked tree is ${HEAD}, pushed commit is ${OTHER}; check out the branch first`,
  );
});

test("an unresolvable annotated tag rejects", () => {
  const tagRef: PushRef = {
    localRef: "refs/tags/v1",
    localSha: TAG_OBJECT,
    remoteRef: "refs/tags/v1",
    remoteSha: ZERO,
  };
  const decision = decidePushRefs([tagRef], HEAD, noTagResolution);
  expect(decision.kind).toBe("reject");
  expect(decision.reason).toMatch(/cannot resolve pushed ref refs\/tags\/v1/u);
});

test("no refs falls back to a normal check decision", () => {
  expect(decidePushRefs([], HEAD, noTagResolution)).toEqual({
    kind: "checks",
    targetIsMain: false,
  });
});
