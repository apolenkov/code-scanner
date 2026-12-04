import { useState } from "react";

import type { DriftInfo } from "../api/types.js";
import { hasDrift } from "../model/scan-request.js";
import type { UrlState } from "../model/url-state.js";

type DriftAcknowledgment = Readonly<{
  readonly resume: string;
  readonly path: string | null;
}>;

export type DriftState = Readonly<{
  readonly ready: boolean;
  readonly drifted: boolean;
  readonly acknowledged: boolean;
}>;

export const driftState = (
  resumeId: string | null,
  data:
    { readonly scanId: string; readonly drift: DriftInfo } | null | undefined,
  acknowledgment: DriftAcknowledgment | null,
  path: string | null,
  resumeTarget: string | undefined,
): DriftState => ({
  ready: resumeId === null || data?.scanId === resumeId,
  drifted:
    data === null ||
    data === undefined ||
    resumeId === null ||
    resumeTarget === undefined
      ? false
      : Object.is(data.scanId, resumeId) &&
        path === resumeTarget &&
        hasDrift(data.drift),
  acknowledged:
    resumeId !== null &&
    acknowledgment?.resume === resumeId &&
    acknowledgment.path === path,
});

/** Drift acknowledgment checkbox state, keyed to the resume id + path. */
export const useDriftAcknowledgment = (url: UrlState) => {
  const [acknowledgment, setAcknowledgment] =
    useState<DriftAcknowledgment | null>(null);
  const setDriftAcknowledged = (checked: boolean): void =>
    setAcknowledgment(
      checked && url.resume !== null
        ? { resume: url.resume, path: url.path }
        : null,
    );
  return { acknowledgment, setDriftAcknowledged };
};
