// External-check status (spec cli-contract, "external check off by
// default"): a run whose streams call no external service says so once.

import type { CustomDetectorSpec } from "@codescan/core";
import { EXTERNAL_DETECTOR_IDS } from "@codescan/core";

export const EXTERNAL_DISABLED_LINE =
  "external check disabled: only local streams run (enable agw, pi or an http customDetectors entry via --streams)";

const EXTERNAL_IDS: ReadonlySet<string> = new Set(EXTERNAL_DETECTOR_IDS);

/** True when an enabled stream sends file text to an external service:
 * a built-in external stream or an `http` custom detector. */
export const hasExternalCheck = (
  streams: readonly string[],
  customDetectors: readonly CustomDetectorSpec[],
): boolean =>
  streams.some(
    (id) =>
      EXTERNAL_IDS.has(id) ||
      customDetectors.some((spec) => spec.id === id && spec.kind === "http"),
  );
