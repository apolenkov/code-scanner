// Findings of one AGW chunk: entity positions → RawFindingInput with
// 1-based line spans (spec detector-remote-agw "line recovery").

import type { DetectorResult, RawFindingInput } from "@codescan/core";
import { kindFromAgwType } from "@codescan/core";

import type { TextChunk } from "./agw-chunking.js";
import { lineAt } from "./agw-chunking.js";
import type { PositionedEntity } from "./agw-position.js";

// Version bump invalidates cached findings whose spans came from the
// first-match-only normalized position recovery (CS-AUD-33). Chunking
// changes that leave every cached success valid — the 10000-char limit,
// splitting over-limit lines, packing small files into one request —
// keep the version: an over-limit file used to fail, errors are never
// cached, and packed findings equal per-file findings
// (fix-agw-limits-and-errors design D6, pack-small-files-agw design).
export const AGW_DETECTOR_VERSION = "agw@0.1.1:returnAnonymizedMapping";

const confidenceFor = (
  quality: PositionedEntity["matchQuality"],
): "medium" | "low" => (quality === "verbatim" ? "medium" : "low");

export const toFindings = (
  positioned: readonly PositionedEntity[],
  chunk: TextChunk,
  lineStarts: readonly number[],
): readonly RawFindingInput[] =>
  positioned.map((pos) => ({
    kind: kindFromAgwType(pos.entity.type),
    excerpt: pos.entity.original,
    ...(pos.offset === undefined
      ? {}
      : {
          span: {
            startLine: lineAt(lineStarts, chunk.offset + pos.offset),
            endLine: lineAt(lineStarts, chunk.offset + pos.offset + pos.length),
          },
        }),
    confidence: confidenceFor(pos.matchQuality),
    detectorVersion: AGW_DETECTOR_VERSION,
  }));

export const EMPTY_FILE_RESULT: DetectorResult = {
  status: "skipped",
  reason: "agw-empty-file",
  diagnostics: [
    {
      code: "agw-empty-file",
      message: "empty file — nothing to submit",
    },
  ],
};
