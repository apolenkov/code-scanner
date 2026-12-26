// Pure finding constructors for report tests; no writer or filesystem setup.
import type { Finding, RawFindingInput } from "@codescan/core";
import { normalizeFinding } from "@codescan/core";

export const makeRawFinding = (
  path: string,
  raw: Partial<RawFindingInput> = {},
  reveal = false,
): Finding =>
  normalizeFinding(
    {
      kind: "credential-secret",
      excerpt: "supersecretkey123",
      confidence: "high",
      detectorVersion: "t@1",
      ...raw,
    },
    { path, detector: "oss", reveal },
  );

export interface FindingSpec {
  readonly line: number;
  readonly excerpt: string;
  readonly reveal?: boolean;
}

export const makeLineFinding = (path: string, kind: Finding["kind"], spec: FindingSpec): Finding =>
  normalizeFinding(
    {
      kind,
      span: { startLine: spec.line, endLine: spec.line },
      excerpt: spec.excerpt,
      confidence: "high",
      detectorVersion: "t@1",
    },
    { path, detector: "oss", reveal: spec.reveal ?? false },
  );
