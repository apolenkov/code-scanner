// Shared shapes of the recall corpus: the label row written to
// `labels.jsonl` (truth layer + contract layer). Labels live OUTSIDE the
// scanned `repo/` tree.

import type { FindingKind } from "@codescan/core";

/** Streams that can be expected to find a case (`expectedBy`). */
export type ExpectedStream = "oss" | "pi";

export type RecallTruth = "pos" | "hard-neg";

export type RecallEncoding = "utf8" | "utf8-bom-crlf" | "cp1251" | "binary";

export interface LabelSpan {
  readonly startLine: number;
  readonly endLine: number;
}

/** One `labels.jsonl` row. `caseId` is unique per row; the second path of an
 * intentionally duplicated file carries the suffix `@copy`. */
export interface RecallLabel {
  readonly caseId: string;
  readonly family: string;
  readonly path: string;
  readonly truth: RecallTruth;
  readonly kind: FindingKind;
  readonly span: LabelSpan;
  /** Contract layer: streams that must find a positive. Empty for hard-negs and known gaps. */
  readonly expectedBy: readonly ExpectedStream[];
  readonly format: string;
  readonly encoding: RecallEncoding;
  readonly placement: string;
}
