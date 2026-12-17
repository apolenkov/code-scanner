export interface PushRef {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export interface ParsedPushRefs {
  readonly refs: readonly PushRef[];
  readonly error?: string;
}

export interface PushRefDecision {
  readonly kind: "checks" | "deletions-only" | "reject";
  readonly targetIsMain: boolean;
  readonly reason?: string;
}

export type CommitResolver = (sha: string) => string | undefined;

const ZERO_SHA = /^0+$/u;
const EXPECTED_FIELDS = 4;

const mismatchReason = (headSha: string, pushedSha: string): string =>
  `checked tree is ${headSha}, pushed commit is ${pushedSha}; check out the branch first`;

const parseLine = (line: string): PushRef | undefined => {
  const fields = line.trim().split(/\s+/u);
  if (fields.length !== EXPECTED_FIELDS) return undefined;
  const [localRef, localSha, remoteRef, remoteSha] = fields;
  if (
    localRef === undefined ||
    localSha === undefined ||
    remoteRef === undefined ||
    remoteSha === undefined
  ) {
    return undefined;
  }
  return { localRef, localSha, remoteRef, remoteSha };
};

export const parsePushRefs = (raw: string): ParsedPushRefs => {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const refs: PushRef[] = [];
  for (const line of lines) {
    const ref = parseLine(line);
    if (ref === undefined) return { refs: [], error: `malformed pre-push line: ${line}` };
    refs.push(ref);
  }
  return { refs };
};

const pushedCommit = (ref: PushRef, dereferenceCommit: CommitResolver): string | undefined =>
  ref.localRef.startsWith("refs/tags/") ? dereferenceCommit(ref.localSha) : ref.localSha;

const rejectionReason = (
  ref: PushRef,
  headSha: string,
  dereferenceCommit: CommitResolver,
): string | undefined => {
  if (ZERO_SHA.test(ref.localSha)) return undefined;
  const commit = pushedCommit(ref, dereferenceCommit);
  if (commit === undefined) {
    return `cannot resolve pushed ref ${ref.localRef} (${ref.localSha}) to a commit`;
  }
  if (commit !== headSha) return mismatchReason(headSha, commit);
  return undefined;
};

export const decidePushRefs = (
  refs: readonly PushRef[],
  headSha: string,
  dereferenceCommit: CommitResolver,
): PushRefDecision => {
  if (refs.length === 0) return { kind: "checks", targetIsMain: false };
  const hasUpdate = refs.some((ref) => !ZERO_SHA.test(ref.localSha));
  if (!hasUpdate) return { kind: "deletions-only", targetIsMain: false };
  const targetIsMain = refs.some(
    (ref) => !ZERO_SHA.test(ref.localSha) && ref.remoteRef === "refs/heads/main",
  );
  for (const ref of refs) {
    const reason = rejectionReason(ref, headSha, dereferenceCommit);
    if (reason !== undefined) return { kind: "reject", targetIsMain, reason };
  }
  return { kind: "checks", targetIsMain };
};
