import { useState } from "react";

import type { StreamOption } from "../api/types.js";
import {
  splitSelection,
  startHint,
  submitDisabled,
} from "../model/scan-request.js";
import type { UrlState } from "../model/url-state.js";
import type { DriftState } from "./use-drift-ack.js";
import { driftState, useDriftAcknowledgment } from "./use-drift-ack.js";
import { useResumePrefill } from "./use-resume-prefill.js";
import { useScanResources } from "./use-scan-resources.js";
import { useScanSubmit } from "./use-scan-submit.js";
import { useStreamDefaults } from "./use-stream-defaults.js";
import { useStreamSelection } from "./use-stream-selection.js";

/** Form-level state and submit flow of the new-scan view: live stream
 * checks plus the queue tickets that follow a 202 answer. */

interface ScanFormDeps {
  readonly api: Parameters<typeof useScanResources>[0];
  readonly url: UrlState;
  readonly setUrl: Parameters<typeof useStreamSelection>[0];
}

const statusPart = (
  url: UrlState,
  options: readonly StreamOption[],
  submission: { readonly busy: boolean },
  loading: boolean,
  drift: DriftState,
  driftError: Error | undefined,
) => {
  const { runnable, blocked } = splitSelection(url.streams, options);
  const baseBlocked = submitDisabled(
    submission.busy,
    loading,
    url.resume,
    drift.ready && driftError === undefined,
    driftError,
    drift.drifted,
    drift.acknowledged,
  );
  // No runnable stream means no honest start — including an empty
  // selection after the check deselected everything. While the check is
  // still loading the button already stays blocked via `loading`.
  const nothingRunnable = !loading && runnable.length === 0;
  return {
    submitBlocked: baseBlocked || nothingRunnable,
    submitNote:
      startHint(url.streams, options) ??
      (nothingRunnable
        ? "No available streams selected — choose an available stream."
        : undefined),
    runnableStreams: runnable,
    blockedStreams: blocked,
  };
};

interface AssembleDeps {
  readonly resources: ReturnType<typeof useScanResources>;
  readonly streams: ReturnType<typeof useStreamSelection>;
  readonly ack: ReturnType<typeof useDriftAcknowledgment>;
  readonly reveal: boolean;
  readonly setReveal: (next: boolean) => void;
  readonly drift: DriftState;
  readonly submission: ReturnType<typeof useScanSubmit>;
  readonly defaults: ReturnType<typeof useStreamDefaults>;
  readonly url: UrlState;
  readonly status: ReturnType<typeof statusPart>;
}

const recentTargetsOf = (
  resources: ReturnType<typeof useScanResources>,
): readonly string[] => [
  ...new Set(
    resources.recentScans.data?.scans.map((scan) => scan.targetDir) ?? [],
  ),
];

const loadErrorOf = (
  resources: ReturnType<typeof useScanResources>,
): string | undefined =>
  resources.streamOptions.error?.message ??
  resources.resume.error?.message ??
  resources.resumeDrift.error?.message;

const assembleResult = (deps: AssembleDeps) => ({
  streamOptions: deps.resources.streamOptions,
  resumeDrift: deps.resources.resumeDrift,
  selection: { streams: deps.url.streams, ossTools: deps.streams.ossTools },
  drift: deps.drift,
  recentTargets: recentTargetsOf(deps.resources),
  loadError: loadErrorOf(deps.resources),
  loadingResume: deps.resources.resume.loading && deps.url.resume !== null,
  reveal: deps.reveal,
  setReveal: (next: boolean) => {
    deps.submission.clearError();
    deps.setReveal(next);
  },
  busy: deps.submission.busy,
  error: deps.submission.error,
  submit: deps.submission.submit,
  clearError: deps.submission.clearError,
  queued: deps.submission.queued,
  cancelQueued: deps.submission.cancelQueued,
  undoAvailable: deps.submission.undoAvailable,
  undoCancel: deps.submission.undoCancel,
  submitBlocked: deps.status.submitBlocked,
  submitNote: deps.status.submitNote,
  deselected: deps.defaults.deselected,
  agwAuthFailure: deps.defaults.agwAuthFailure,
  runnableStreams: deps.status.runnableStreams,
  blockedStreams: deps.status.blockedStreams,
  updateSelection: (
    next: Parameters<typeof deps.streams.updateSelection>[0],
  ) => {
    deps.submission.clearError();
    deps.streams.updateSelection(next);
  },
  setDriftAcknowledged: (checked: boolean) => {
    deps.submission.clearError();
    deps.ack.setDriftAcknowledged(checked);
  },
});

const driftOf = (
  url: UrlState,
  resources: ReturnType<typeof useScanResources>,
  ack: ReturnType<typeof useDriftAcknowledgment>,
): DriftState =>
  driftState(
    url.resume,
    resources.resumeDrift.data,
    ack.acknowledgment,
    url.path,
    resources.resume.data?.targetDir,
  );

const useFormCore = (
  url: UrlState,
  setUrl: ScanFormDeps["setUrl"],
  resources: ReturnType<typeof useScanResources>,
  streams: ReturnType<typeof useStreamSelection>,
  ack: ReturnType<typeof useDriftAcknowledgment>,
  reveal: boolean,
  deps: ScanFormDeps,
) => {
  const defaults = useStreamDefaults({
    url,
    setUrl,
    options: resources.streamOptions.data?.options,
    ossTools: streams.ossTools,
    setOssTools: streams.setOssTools,
  });
  const drift = driftOf(url, resources, ack);
  const submission = useScanSubmit({
    ...deps,
    ossTools: streams.ossTools,
    reveal,
    drift,
    driftError: resources.resumeDrift.error,
    options: resources.streamOptions.data?.options ?? [],
  });
  const status = statusPart(
    url,
    resources.streamOptions.data?.options ?? [],
    submission,
    resources.streamOptions.loading,
    drift,
    resources.resumeDrift.error,
  );
  return { defaults, drift, submission, status };
};

export const useScanForm = (deps: ScanFormDeps) => {
  const { api, url, setUrl } = deps;
  const resources = useScanResources(api, url);
  const streams = useStreamSelection(setUrl);
  const ack = useDriftAcknowledgment(url);
  const [reveal, setReveal] = useState(false);
  useResumePrefill(resources, url, setUrl, streams.setOssTools);
  const core = useFormCore(url, setUrl, resources, streams, ack, reveal, deps);
  return assembleResult({
    resources,
    streams,
    ack,
    reveal,
    setReveal,
    drift: core.drift,
    submission: core.submission,
    defaults: core.defaults,
    url,
    status: core.status,
  });
};
