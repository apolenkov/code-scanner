// Http-transport scan body for a custom detector: POST {path, text} →
// entities; kindMap maps entity.type → finding kind ("*" fallback), and
// each entity's position is recovered against the file text — verbatim
// claims keep "medium" confidence, weaker matches degrade to "low".

import type {
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  ScanDiagnostic,
} from "@codescan/core";

import type { ConsumedOffsets, LocatedExcerpt } from "../excerpt-verify/excerpt-verify.js";
import { lineStartOffsets, locateHttpEntity, spanFor } from "../excerpt-verify/excerpt-verify.js";
import type { CustomFetch, CustomHttpEntity } from "../excerpt-verify/http.adapter.js";
import { runCustomHttp } from "../excerpt-verify/http.adapter.js";
import { CUSTOM_DEFAULT_TIMEOUT_MS } from "./command.adapter.js";
import { CUSTOM_DIAG } from "./custom.errors.js";
import type { CustomHttpConfig } from "./custom-config.js";
import { diag, errorResult, toRaw } from "./custom-result.js";

const locatedToSpan = (
  located: LocatedExcerpt,
  starts: readonly number[],
): RawFindingInput["span"] =>
  located.offset === undefined ? undefined : spanFor(starts, located.offset, located.length);

interface HttpEntityCtx {
  readonly kindMap: CustomHttpConfig["kindMap"];
  readonly text: string;
  readonly starts: readonly number[];
  readonly consumed: ConsumedOffsets;
  readonly version: string;
}

// Own keys only: a plain config object inherits Object.prototype, so a
// type string like "toString" or "constructor" would otherwise map to
// an inherited member. An own "*" stays the wildcard fallback.
const kindFor = (
  kindMap: CustomHttpConfig["kindMap"],
  type: string,
): RawFindingInput["kind"] | undefined =>
  (Object.hasOwn(kindMap, type) ? kindMap[type] : undefined) ??
  (Object.hasOwn(kindMap, "*") ? kindMap["*"] : undefined);

const entityToFinding = (
  entity: CustomHttpEntity,
  ctx: HttpEntityCtx,
): RawFindingInput | undefined => {
  const kind = kindFor(ctx.kindMap, entity.type);
  if (kind === undefined) {
    return undefined;
  }
  const located = locateHttpEntity({
    entity,
    text: ctx.text,
    consumed: ctx.consumed,
  });
  return toRaw({
    kind,
    excerpt: entity.original,
    confidence: located.matchQuality === "verbatim" ? "medium" : "low",
    span: locatedToSpan(located, ctx.starts),
    detectorVersion: ctx.version,
  });
};

const httpDiagnostics = (invalidEntities: number, unmapped: number): readonly ScanDiagnostic[] => [
  ...(invalidEntities > 0
    ? [
        diag(
          CUSTOM_DIAG.entityInvalid,
          `${String(invalidEntities)} response entit(y/ies) fail the wire shape`,
        ),
      ]
    : []),
  ...(unmapped > 0
    ? [
        diag(
          CUSTOM_DIAG.kindUnmapped,
          `${String(unmapped)} entit(y/ies) dropped: no kindMap key and no "*"`,
        ),
      ]
    : []),
];

const entityCtx = (
  config: CustomHttpConfig,
  input: DetectorInput,
  version: string,
): HttpEntityCtx => ({
  kindMap: config.kindMap,
  text: input.item.text,
  starts: lineStartOffsets(input.item.text),
  consumed: new Map(),
  version,
});

export interface HttpScanRequest {
  readonly input: DetectorInput;
  readonly config: CustomHttpConfig;
  readonly headers: Record<string, string>;
  readonly version: string;
  readonly fetchImpl: CustomFetch | undefined;
}

const scanHttpBody = async ({
  input,
  config,
  headers,
  version,
  fetchImpl,
}: HttpScanRequest): Promise<DetectorResult> => {
  const result = await runCustomHttp({
    path: input.item.path,
    text: input.item.text,
    options: {
      endpoint: config.endpoint,
      headers,
      timeoutMs: config.timeoutMs ?? CUSTOM_DEFAULT_TIMEOUT_MS,
    },
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
    signal: input.signal,
  });
  const ctx = entityCtx(config, input, version);
  const mapped = result.entities.map((entity) => entityToFinding(entity, ctx));
  const findings = mapped.filter((finding): finding is RawFindingInput => finding !== undefined);
  const diagnostics = httpDiagnostics(result.invalidEntities, mapped.length - findings.length);
  return {
    status: "ok",
    findings,
    ...(diagnostics.length === 0 ? {} : { diagnostics }),
  };
};

export const scanHttp = async (request: HttpScanRequest): Promise<DetectorResult> => {
  try {
    return await scanHttpBody(request);
  } catch (error) {
    return errorResult(error);
  }
};
