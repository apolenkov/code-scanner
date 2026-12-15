// Shaping a parsed batch answer into per-member DetectorResults (spec
// detector-pi-agent-batch "batch-mode accounting"): the shared call's usage is
// split evenly with the remainder and the `attempts` flag on the first
// member; package-level failures are marked for the caller's fallback.

import type { DetectorResult, ScanDiagnostic } from "@codescan/core";

import { PI_DIAGNOSTICS } from "../pi-domain-hint/pi.constants.js";
import { excerptDiagnostics, toFinding } from "../pi-domain-hint/pi-verdict-result.js";
import { splitUsage } from "./pi-batch-pack.js";
import { setSlot } from "./pi-batch-state.js";
import type { BatchMemberVerification, PiBatchEntry } from "./pi-batch-verdict.js";

export type BatchResultSlots = (DetectorResult | undefined)[];

const misattributedDiagnostics = (count: number): readonly ScanDiagnostic[] =>
  count === 0
    ? []
    : [
        {
          code: PI_DIAGNOSTICS.batchMisattributed,
          message: `${String(count)} finding(s) quote a different batch member's text`,
        },
      ];

interface MemberResultOptions {
  readonly share: { readonly input: number; readonly output: number };
  readonly isFirst: boolean;
  readonly version: string;
}

const memberResult = (
  verification: BatchMemberVerification,
  { share, isFirst, version }: MemberResultOptions,
): DetectorResult => {
  const diagnostics = [
    ...excerptDiagnostics(verification.dropped),
    ...misattributedDiagnostics(verification.misattributed),
  ];
  return {
    status: "ok",
    findings: verification.verified.map((f) => toFinding(f, version)),
    ...(diagnostics.length === 0 ? {} : { diagnostics }),
    usage: { ...share, attempts: isFirst ? 1 : 0 },
  };
};

/** A member whose signal is aborted — before or during the package call —
 * is skipped outright; no new process may be started for it (spec: an
 * aborted signal yields `pi-scan-aborted`). */
export const BATCH_CANCELLED: DetectorResult = {
  status: "skipped",
  reason: "pi-scan-aborted",
};

const FALLBACK_DIAGNOSTIC: ScanDiagnostic = {
  code: PI_DIAGNOSTICS.batchFallback,
  message: "package call failed; the file was re-checked per file",
};

/** Tags a per-file fallback result of a failed package's member. */
export const withFallbackDiagnostic = (result: DetectorResult): DetectorResult => ({
  ...result,
  diagnostics: [...(result.diagnostics ?? []), FALLBACK_DIAGNOSTIC],
});

/** The failed package call's spent `usage` lands wholly on the first
 * member's own result (spec "failed package accounting"): tokens sum,
 * `attempts` grows by the single package invocation — a call that
 * produced no usage is uncounted, mirroring the ordinary path. */
export const mergeSpentUsage = (
  result: DetectorResult,
  spent: { readonly input: number; readonly output: number } | undefined,
): DetectorResult => {
  if (spent === undefined || result.status === "skipped") {
    return result;
  }
  const own = result.usage;
  return {
    ...result,
    usage: {
      input: (own?.input ?? 0) + spent.input,
      output: (own?.output ?? 0) + spent.output,
      attempts: (own?.attempts ?? (own === undefined ? 0 : 1)) + 1,
    },
  };
};

export interface DistributeRequest {
  readonly slots: BatchResultSlots;
  readonly members: readonly number[];
  readonly entries: readonly PiBatchEntry[];
  readonly verifications: readonly BatchMemberVerification[];
  readonly usage: { readonly input: number; readonly output: number };
  readonly version: string;
}

interface UpdateInput {
  readonly request: DistributeRequest;
  readonly entry: PiBatchEntry;
  readonly index: number;
  readonly shares: readonly { readonly input: number; readonly output: number }[];
}

const entryUpdate = ({
  request,
  entry,
  index,
  shares,
}: UpdateInput): readonly (readonly [number, DetectorResult])[] => {
  const verification = request.verifications[index];
  const memberSlot = request.members[entry.file - 1];
  const share = shares[entry.file - 1];
  if (verification === undefined || memberSlot === undefined || share === undefined) {
    return [];
  }
  const result = memberResult(verification, {
    share,
    isFirst: entry.file === 1,
    version: request.version,
  });
  return [[memberSlot, result] as const];
};

/** Maps verdict entries onto member slots by their 1-based file number
 * and writes each member's result with its share of the package usage. */
export const distribute = (request: DistributeRequest): BatchResultSlots => {
  const shares = splitUsage(request.usage, request.members.length);
  const slots = [...request.slots];
  for (const [index, entry] of request.entries.entries()) {
    for (const [memberSlot, result] of entryUpdate({ request, entry, index, shares })) {
      setSlot(slots, memberSlot, result);
    }
  }
  return slots;
};
