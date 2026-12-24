import type { DetectorResult, RawFindingInput, ScanDiagnostic } from "@codescan/core";

import type { PiAssistantMessage } from "../jsonl-parse/jsonl-parse.js";
import { PI_DIAGNOSTICS } from "../pi.constants.js";
import type { PiVerdictFinding } from "../pi-detector/verdict-schema.js";
import { parsePiVerdict, verifyVerdictFindings } from "../pi-detector/verdict-schema.js";
import { isPiStopReasonOk, piStopReasonCode } from "./pi-message.js";

export const toFinding = (verdict: PiVerdictFinding, version: string): RawFindingInput => ({
  kind: verdict.kind,
  span: { startLine: verdict.line, endLine: verdict.line },
  excerpt: verdict.excerpt,
  confidence: "medium",
  detectorVersion: version,
});

export const excerptDiagnostics = (dropped: number): readonly ScanDiagnostic[] =>
  dropped === 0
    ? []
    : [
        {
          code: PI_DIAGNOSTICS.excerptDropped,
          message: `${String(dropped)} verdict finding(s) dropped: excerpt not found on claimed line`,
        },
      ];

const invalidFindingResult = (usage: {
  readonly input: number;
  readonly output: number;
}): DetectorResult => ({
  status: "error",
  code: PI_DIAGNOSTICS.verdictInvalid,
  usage,
});

/** Malformed or unverifiable nonempty results must never become checked-clean. */
export const verdictResult = (
  message: PiAssistantMessage,
  sourceText: string,
  version: string,
): DetectorResult => {
  if (!isPiStopReasonOk(message.stopReason)) {
    return {
      status: "error",
      code: piStopReasonCode(message.stopReason, message.errorMessage),
    };
  }
  const usage = { input: message.usage.input, output: message.usage.output };
  const verdict = parsePiVerdict(message.text);
  if (verdict === undefined) {
    return invalidFindingResult(usage);
  }
  const { verified, dropped } = verifyVerdictFindings(verdict.findings, sourceText);
  if (verified.length === 0 && dropped > 0) {
    return invalidFindingResult(usage);
  }
  const diagnostics = excerptDiagnostics(dropped);
  return {
    status: "ok",
    findings: verified.map((finding) => toFinding(finding, version)),
    ...(diagnostics.length === 0 ? {} : { diagnostics }),
    usage,
  };
};

export const EMPTY_FILE_RESULT: DetectorResult = {
  status: "skipped",
  reason: PI_DIAGNOSTICS.emptyFile,
  diagnostics: [{ code: PI_DIAGNOSTICS.emptyFile, message: "empty file — nothing to scan" }],
};

export const fileTooLargeResult = (maxFileBytes: number): DetectorResult => ({
  status: "skipped",
  reason: PI_DIAGNOSTICS.fileTooLarge,
  diagnostics: [
    {
      code: PI_DIAGNOSTICS.fileTooLarge,
      message: `file exceeds pi cap of ${String(maxFileBytes)} bytes`,
    },
  ],
});
