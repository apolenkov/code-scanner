import { useState } from "react";

import type { DriftInfo } from "../../api/types.js";
import { hasDrift } from "../../model/scan-request/scan-request.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";

type DriftAcknowledgment = Readonly<{
  readonly resume: string;
  readonly path: string | null;
}>;

export type DriftState = Readonly<{
  readonly ready: boolean;
  readonly drifted: boolean;
  readonly acknowledged: boolean;
}>;

export interface DriftStateInput {
  readonly resumeId: string | null;
  readonly data: { readonly scanId: string; readonly drift: DriftInfo } | null | undefined;
  readonly acknowledgment: DriftAcknowledgment | null;
  readonly path: string | null;
  readonly resumeTarget: string | undefined;
}

export const driftState = ({
  resumeId,
  data,
  acknowledgment,
  path,
  resumeTarget,
}: DriftStateInput): DriftState => ({
  ready: resumeId === null || data?.scanId === resumeId,
  drifted:
    data === null || data === undefined || resumeId === null || resumeTarget === undefined
      ? false
      : Object.is(data.scanId, resumeId) && path === resumeTarget && hasDrift(data.drift),
  acknowledged:
    resumeId !== null && acknowledgment?.resume === resumeId && acknowledgment.path === path,
});

export interface DriftAcknowledgmentState {
  readonly acknowledgment: DriftAcknowledgment | null;
  readonly setDriftAcknowledged: (checked: boolean) => void;
}

/** Drift acknowledgment checkbox state, keyed to the resume id + path. */
export const useDriftAcknowledgment = (url: UrlState): DriftAcknowledgmentState => {
  const [acknowledgment, setAcknowledgment] = useState<DriftAcknowledgment | null>(null);
  const setDriftAcknowledged = (checked: boolean): void => {
    setAcknowledgment(
      checked && url.resume !== null ? { resume: url.resume, path: url.path } : null,
    );
  };
  return { acknowledgment, setDriftAcknowledged };
};
