// Classifier-gate usage rules (spec pi-classifier-gate): the gate only
// makes sense with the `pi` stream selected, and its endpoint must keep the
// file text on a trusted transport — loopback or https. A plaintext remote
// endpoint is a usage error, never a silent downgrade of the data boundary.

import {
  GATE_URL_PARTS_MESSAGE,
  hasUserinfoQueryOrFragment,
} from "@codescan/core";

import { ArgsError } from "./args-error.js";
import { isLoopbackUrl, safeOrigin } from "./loopback-url.js";

const err = (message: string): never => {
  throw new ArgsError(message);
};

interface GateFlagOverrides {
  readonly piGateUrl?: string;
  readonly piGateThreshold?: number;
  readonly piGateModel?: string;
  readonly noPiGate?: boolean;
}

interface GateFlagValues {
  readonly "pi-gate-url"?: string;
  readonly "pi-gate-threshold"?: string;
  readonly "pi-gate-model"?: string;
  readonly "no-pi-gate"?: boolean;
  readonly streams?: string;
}

const nonEmpty = (raw: string, flag: string): string =>
  raw.trim() !== "" ? raw : err(`--${flag} must not be empty`);

/** Gate threshold: a probability in 0..1, the score comparison bound. */
const probability = (raw: string): number => {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : err(`--pi-gate-threshold must be in 0..1, got "${raw}"`);
};

/** Flags → typed overrides; absent flags stay absent so the merge layer can
 * tell "not given" from an explicit value. */
export const gateFlagsFrom = (v: GateFlagValues): GateFlagOverrides => {
  const url = v["pi-gate-url"];
  const threshold = v["pi-gate-threshold"];
  const model = v["pi-gate-model"];
  return {
    ...(url === undefined ? {} : { piGateUrl: nonEmpty(url, "pi-gate-url") }),
    ...(threshold === undefined
      ? {}
      : { piGateThreshold: probability(threshold) }),
    ...(model === undefined
      ? {}
      : { piGateModel: nonEmpty(model, "pi-gate-model") }),
    ...(v["no-pi-gate"] === true ? { noPiGate: true } : {}),
  };
};

/** Rejects a gate that cannot run: threshold/model without an endpoint, a
 * remote plaintext endpoint, or a scan that excludes `pi`. */
export const rejectUnusableGate = (v: GateFlagValues): void => {
  const url = v["pi-gate-url"];
  const asked =
    url !== undefined ||
    v["pi-gate-threshold"] !== undefined ||
    v["pi-gate-model"] !== undefined;
  if (!asked) return;
  if (url === undefined) {
    return err(
      "--pi-gate-threshold/--pi-gate-model need --pi-gate-url to enable the gate",
    );
  }
  const streams = v.streams;
  const selected = streams?.split(",").map((stream) => stream.trim());
  if (selected !== undefined && !selected.includes("pi")) {
    return err(
      "the classifier gate requires the pi stream (--streams must include pi)",
    );
  }
  if (hasUserinfoQueryOrFragment(url)) {
    return err(`--pi-gate-url ${GATE_URL_PARTS_MESSAGE}`);
  }
  if (isLoopbackUrl(url)) return;
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      return undefined;
    }
  })();
  if (parsed === undefined) {
    return err(`--pi-gate-url is not a valid URL (${safeOrigin(url)})`);
  }
  if (parsed.protocol !== "https:") {
    return err(
      "--pi-gate-url outside loopback must use https: the gate reads every file of the scan",
    );
  }
};
