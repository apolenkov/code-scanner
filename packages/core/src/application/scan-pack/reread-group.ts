// Re-reads a dedupe group's members through the shared files semaphore.
import type { FileItem } from "../../domain/baseline/file-item.js";
import { GENERIC_ERROR_CODE, safeCode } from "../safe-diagnostic/safe-diagnostic-codes.js";
import type { DedupeGroup, ScanConfig, ScanDeps } from "../scan-stream-control/scan-types.js";
import type { Semaphore } from "../scan-stream-control/semaphore.js";

const signalAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;
const FILE_CHANGED = "file-changed";

/** Re-read every path in the group through the shared files semaphore.
 * Only the canonical text is retained; any drift in any duplicate
 * path fails the whole group before its bytes reach a detector. */
type MemberRead =
  | { readonly status: "aborted" }
  | { readonly status: "failure"; readonly code: string }
  | { readonly status: "read"; readonly item: FileItem };

interface RereadMemberRequest {
  readonly member: DedupeGroup["members"][number];
  readonly group: DedupeGroup;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly filesSem: Semaphore;
}

const classifyReread = (
  reread: Awaited<ReturnType<ScanDeps["fileSource"]["read"]>>,
  member: DedupeGroup["members"][number],
  group: DedupeGroup,
): MemberRead => {
  if (!reread.ok) {
    return {
      status: "failure",
      code: "error" in reread ? safeCode(reread.error.code, GENERIC_ERROR_CODE) : FILE_CHANGED,
    };
  }
  if (reread.item.sha256 !== member.sha256 || reread.item.sha256 !== group.canonical.sha256) {
    return { status: "failure", code: FILE_CHANGED };
  }
  return { status: "read", item: reread.item };
};

const rereadMember = async (request: RereadMemberRequest): Promise<MemberRead> => {
  const { member, group, config, deps, filesSem } = request;
  if (signalAborted(deps.signal)) {
    return { status: "aborted" };
  }
  const reread = await filesSem.run(() =>
    deps.fileSource.read(member, {
      maxFileBytes: config.maxFileBytes,
      rootDir: config.targetDir,
    }),
  );
  if (signalAborted(deps.signal)) {
    return { status: "aborted" };
  }
  return classifyReread(reread, member, group);
};

export interface RereadGroupRequest {
  readonly group: DedupeGroup;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly filesSem: Semaphore;
}

interface RereadState {
  readonly canonicalItem: FileItem | undefined;
  readonly abort: boolean;
  readonly failure: string | undefined;
}

const rereadMemberInto = async (
  state: RereadState,
  member: DedupeGroup["members"][number],
  request: RereadGroupRequest,
): Promise<RereadState> => {
  if (state.failure !== undefined || state.abort) return state;
  const result = await rereadMember({
    member,
    group: request.group,
    config: request.config,
    deps: request.deps,
    filesSem: request.filesSem,
  });
  if (result.status === "aborted") return { ...state, abort: true };
  if (result.status === "failure") return { ...state, failure: result.code };
  return member.path === request.group.canonical.path
    ? { ...state, canonicalItem: result.item }
    : state;
};

export const rereadGroup = async (
  request: RereadGroupRequest,
): Promise<{ item: FileItem | undefined; failure: string | undefined }> => {
  const state = await request.group.members.reduce<Promise<RereadState>>(
    (previous, member) => previous.then((current) => rereadMemberInto(current, member, request)),
    Promise.resolve({ canonicalItem: undefined, abort: false, failure: undefined }),
  );
  if (state.abort) return { item: undefined, failure: undefined };
  if (state.failure !== undefined) return { item: undefined, failure: state.failure };
  return state.canonicalItem === undefined
    ? { item: undefined, failure: FILE_CHANGED }
    : { item: state.canonicalItem, failure: undefined };
};
