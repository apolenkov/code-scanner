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

import { CUSTOM_DEFAULT_TIMEOUT_MS } from "./command.adapter.js";
import { CUSTOM_DIAG } from "./custom.errors.js";
import type { CustomHttpConfig } from "./custom-config.js";
import { diag, errorResult, toRaw } from "./custom-result.js";
import type { LocatedExcerpt } from "./excerpt-verify.js";
import {
  lineStartOffsets,
  locateHttpEntity,
  spanFor,
} from "./excerpt-verify.js";
import type { CustomFetch, CustomHttpEntity } from "./http.adapter.js";
import { runCustomHttp } from "./http.adapter.js";

const locatedToSpan = (
  located: LocatedExcerpt,
  starts: readonly number[],
): RawFindingInput["span"] =>
  located.offset === undefined
    ? undefined
    : spanFor(starts, located.offset, located.length);

interface HttpEntityCtx {
  readonly kindMap: CustomHttpConfig["kindMap"];
  readonly text: string;
  readonly starts: readonly number[];
  readonly consumed: Map<string, Set<number>>;
  readonly version: string;
}

const entityToFinding = (
  entity: CustomHttpEntity,
  ctx: HttpEntityCtx,
): RawFindingInput | undefined => {
  // Own keys only: a plain config object inherits Object.prototype, so a
  // type string like "toString" or "constructor" would otherwise map to
  // an inherited member. An own "*" stays the wildcard fallback.
  const kind =
    (Object.hasOwn(ctx.kindMap, entity.type)
      ? ctx.kindMap[entity.type]
      : undefined) ??
    (Object.hasOwn(ctx.kindMap, "*") ? ctx.kindMap["*"] : undefined);
  if (kind === undefined) {
    return undefined;
  }
  const located = locateHttpEntity(entity, ctx.text, ctx.consumed);
  return toRaw(
    kind,
    entity.original,
    located.matchQuality === "verbatim" ? "medium" : "low",
    locatedToSpan(located, ctx.starts),
    ctx.version,
  );
};

const httpDiagnostics = (
  invalidEntities: number,
  unmapped: number,
): ScanDiagnostic[] => {
  const diagnostics: ScanDiagnostic[] = [];
  if (invalidEntities > 0) {
    diagnostics.push(
      diag(
        CUSTOM_DIAG.entityInvalid,
        `${invalidEntities} response entit(y/ies) fail the wire shape`,
      ),
    );
  }
  if (unmapped > 0) {
    diagnostics.push(
      diag(
        CUSTOM_DIAG.kindUnmapped,
        `${unmapped} entit(y/ies) dropped: no kindMap key and no "*"`,
      ),
    );
  }
  return diagnostics;
};

const entityCtx = (
  config: CustomHttpConfig,
  input: DetectorInput,
  version: string,
): HttpEntityCtx => ({
  kindMap: config.kindMap,
  text: input.item.text,
  starts: lineStartOffsets(input.item.text),
  consumed: new Map<string, Set<number>>(),
  version,
});

export const scanHttp = async (
  input: DetectorInput,
  config: CustomHttpConfig,
  headers: Record<string, string>,
  version: string,
  fetchImpl: CustomFetch | undefined,
): Promise<DetectorResult> => {
  try {
    const result = await runCustomHttp(
      input.item.path,
      input.item.text,
      {
        endpoint: config.endpoint,
        headers,
        timeoutMs: config.timeoutMs ?? CUSTOM_DEFAULT_TIMEOUT_MS,
      },
      fetchImpl,
      input.signal,
    );
    const ctx = entityCtx(config, input, version);
    const mapped = result.entities.map((entity) =>
      entityToFinding(entity, ctx),
    );
    const findings = mapped.filter(
      (finding): finding is RawFindingInput => finding !== undefined,
    );
    const diagnostics = httpDiagnostics(
      result.invalidEntities,
      mapped.length - findings.length,
    );
    return {
      status: "ok",
      findings,
      ...(diagnostics.length === 0 ? {} : { diagnostics }),
    };
  } catch (error) {
    return errorResult(error);
  }
};
