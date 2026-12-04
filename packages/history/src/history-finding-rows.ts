import type { SQLOutputValue } from "node:sqlite";

import type {
  DetectorId,
  Finding,
  FindingEngineId,
  FindingRuleId,
  FindingSpan,
} from "@codescan/core";
import {
  CONFIDENCES,
  FINDING_ENGINE_IDS,
  FINDING_KINDS,
  FINDING_RULE_IDS,
  isDetectorId,
  isDetectorVersionSafe,
  isFindingSpan,
  SEVERITIES,
} from "@codescan/core";

import { piReviewsFromRow } from "./pi-review-rows.js";
import type { Row } from "./row-codecs.js";
import {
  asString,
  asStringList,
  column,
  oneOf,
  parseJson,
} from "./row-codecs.js";

const parseSpan = (
  raw: SQLOutputValue,
  ctx: string,
): FindingSpan | undefined => {
  if (raw === null) return undefined;
  const parsed = parseJson(asString(raw, ctx), ctx);
  if (!isFindingSpan(parsed)) {
    throw new TypeError(`history: ${ctx} has an invalid span`);
  }
  return parsed;
};

const jsonStringList = (
  row: Row,
  name: string,
  ctx: string,
): readonly string[] | undefined => {
  const raw = column(row, name);
  if (raw === null) return undefined;
  const listCtx = `${ctx}.${name}`;
  return asStringList(parseJson(asString(raw, listCtx), ctx), listCtx);
};

const enginesFromRow = (row: Row, ctx: string): FindingEngineId[] | undefined =>
  jsonStringList(row, "engines_json", ctx)?.map((engine) =>
    oneOf<FindingEngineId>(engine, FINDING_ENGINE_IDS, `${ctx}.engines_json`),
  );

const ruleIdsFromRow = (row: Row, ctx: string): readonly FindingRuleId[] =>
  jsonStringList(row, "rule_ids_json", ctx)?.map((ruleId) =>
    oneOf<FindingRuleId>(ruleId, FINDING_RULE_IDS, `${ctx}.rule_ids_json`),
  ) ?? [];

const detectorIdsFromRow = (row: Row, ctx: string): DetectorId[] =>
  asStringList(
    parseJson(asString(column(row, "detector_ids_json"), ctx), ctx),
    `${ctx}.detector_ids_json`,
  ).map((id) => {
    if (!isDetectorId(id)) {
      throw new TypeError(
        `history: ${ctx}.detector_ids_json has an invalid id`,
      );
    }
    return id;
  });

const detectorVersionFromRow = (row: Row, ctx: string): string => {
  const version = asString(column(row, "detector_version"), ctx);
  if (!isDetectorVersionSafe(version)) {
    throw new TypeError(`history: ${ctx}.detector_version is invalid`);
  }
  return version;
};

export const findingFromRow = (row: Row): Finding => {
  const ctx = "findings";
  const span = parseSpan(column(row, "span_json"), `${ctx}.span_json`);
  const engines = enginesFromRow(row, ctx);
  const ruleIds = ruleIdsFromRow(row, ctx);
  const piReviews = piReviewsFromRow(row, `${ctx}.pi_reviews_json`);
  return {
    id: asString(column(row, "finding_id"), ctx),
    kind: oneOf(
      asString(column(row, "kind"), ctx),
      FINDING_KINDS,
      `${ctx}.kind`,
    ),
    severity: oneOf(
      asString(column(row, "severity"), ctx),
      SEVERITIES,
      `${ctx}.severity`,
    ),
    detectors: detectorIdsFromRow(row, ctx),
    ...(engines === undefined ? {} : { engines }),
    ...(ruleIds.length === 1 ? { ruleId: ruleIds[0] } : {}),
    paths: asStringList(
      parseJson(asString(column(row, "paths_json"), ctx), ctx),
      `${ctx}.paths_json`,
    ),
    excerpt: asString(column(row, "excerpt_masked"), ctx),
    ...(span === undefined ? {} : { span }),
    confidence: oneOf(
      asString(column(row, "confidence"), ctx),
      CONFIDENCES,
      `${ctx}.confidence`,
    ),
    detectorVersion: detectorVersionFromRow(row, ctx),
    ...(piReviews === undefined ? {} : { piReviews }),
  };
};
