// Shared shaping helpers for the custom detector transports: wire
// findings → RawFindingInput, typed errors → DetectorResult. Both
// custom-scan-command and custom-scan-http build on these.

import type { DetectorResult, RawFindingInput, ScanDiagnostic } from "@codescan/core";

import { CUSTOM_ERR, CustomError } from "./custom.errors.js";

export const DEFAULT_CONFIDENCE = "medium";

export const diag = (code: string, message: string): ScanDiagnostic => ({
  code,
  message,
});

export interface RawInput {
  readonly kind: RawFindingInput["kind"];
  readonly excerpt: string;
  readonly confidence: RawFindingInput["confidence"];
  readonly span: RawFindingInput["span"];
  readonly detectorVersion: string;
}

export const toRaw = ({
  kind,
  excerpt,
  confidence,
  span,
  detectorVersion,
}: RawInput): RawFindingInput => ({
  kind,
  excerpt,
  confidence,
  detectorVersion,
  ...(span === undefined ? {} : { span }),
});

export const errorResult = (error: unknown): DetectorResult => ({
  status: "error",
  code: error instanceof CustomError ? error.code : CUSTOM_ERR.unexpected,
  ...(error instanceof Error ? { message: error.message } : {}),
});
