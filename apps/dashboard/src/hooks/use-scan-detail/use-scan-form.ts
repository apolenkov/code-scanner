import { useState } from "react";

import type { StreamOption } from "../../api/types.js";
import {
  splitSelection,
  startHint,
  submitDisabled,
} from "../../model/scan-request/scan-request.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import type { DriftState } from "../poll-delay/use-drift-ack.js";
import { driftState, useDriftAcknowledgment } from "../poll-delay/use-drift-ack.js";
import { useResumePrefill } from "../use-now/use-resume-prefill.js";
import { useStreamDefaults } from "../use-slot-queue/use-stream-defaults.js";
import { useStreamSelection } from "../use-slot-queue/use-stream-selection.js";
import { useScanResources } from "./use-scan-resources.js";
import { useScanSubmit } from "./use-scan-submit.js";

/** Form-level state and submit flow of the new-scan view: live stream
 * checks plus the queue tickets that follow a 202 answer. */

interface ScanFormDeps {
  readonly api: Parameters<typeof useScanResources>[0];
  readonly url: UrlState;
  readonly setUrl: Parameters<typeof useStreamSelection>[0];
}

interface StatusPartInput {
  readonly url: UrlState;
  readonly options: readonly StreamOption[];
  readonly submission: { readonly busy: boolean };
  readonly loading: boolean;
  readonly drift: DriftState;
  readonly driftError: Error | undefined;
}

const statusPart = ({ url, options, submission, loading, drift, driftError }: StatusPartInput) => {
  const { runnable, blocked } = splitSelection(url.streams, options);
  const baseBlocked = submitDisabled({
    busy: submission.busy,
    loading,
    resumeId: url.resume,
    driftReady: drift.ready && driftError === undefined,
    driftError,
    drifted: drift.drifted,
    acknowledged: drift.acknowledged,
  });
  // No runnable stream means no honest start — including an empty
  // selection after the check deselected everything. While the check is
  // still loading the button already stays blocked via `loading`.
  const nothingRunnable = !loading && runnable.length === 0;
  return {
    submitBlocked: baseBlocked || nothingRunnable,
    submitNote:
      startHint(url.streams, options) ??
      (nothingRunnable ? "No available streams selected — choose an available stream." : undefined),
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

const recentTargetsOf = (resources: ReturnType<typeof useScanResources>): readonly string[] => [
  ...new Set(resources.recentScans.data?.scans.map((scan) => scan.targetDir) ?? []),
];

const loadErrorOf = (resources: ReturnType<typeof useScanResources>): string | undefined =>
  resources.streamOptions.error?.message ??
  resources.resume.error?.message ??
  resources.resumeDrift.error?.message;

const assembleBase = (deps: AssembleDeps) => ({
  streamOptions: deps.resources.streamOptions,
  resumeDrift: deps.resources.resumeDrift,
  selection: { streams: deps.url.streams, ossTools: deps.streams.ossTools },
  drift: deps.drift,
  recentTargets: recentTargetsOf(deps.resources),
  loadError: loadErrorOf(deps.resources),
  loadingResume: deps.resources.resume.loading && deps.url.resume !== null,
  reveal: deps.reveal,
  busy: deps.submission.busy,
  error: deps.submission.error,
  queued: deps.submission.queued,
  undoAvailable: deps.submission.undoAvailable,
  submitBlocked: deps.status.submitBlocked,
  submitNote: deps.status.submitNote,
  deselected: deps.defaults.deselected,
  agwAuthFailure: deps.defaults.agwAuthFailure,
  runnableStreams: deps.status.runnableStreams,
  blockedStreams: deps.status.blockedStreams,
});

const assembleActions = (deps: AssembleDeps) => ({
  setReveal: (next: boolean) => {
    deps.submission.clearError();
    deps.setReveal(next);
  },
  submit: deps.submission.submit,
  clearError: deps.submission.clearError,
  cancelQueued: deps.submission.cancelQueued,
  undoCancel: deps.submission.undoCancel,
  updateSelection: (next: Parameters<typeof deps.streams.updateSelection>[0]) => {
    deps.submission.clearError();
    deps.streams.updateSelection(next);
  },
  setDriftAcknowledged: (checked: boolean) => {
    deps.submission.clearError();
    deps.ack.setDriftAcknowledged(checked);
  },
});

const assembleResult = (deps: AssembleDeps) => ({
  ...assembleBase(deps),
  ...assembleActions(deps),
});

const driftOf = (
  url: UrlState,
  resources: ReturnType<typeof useScanResources>,
  ack: ReturnType<typeof useDriftAcknowledgment>,
): DriftState =>
  driftState({
    resumeId: url.resume,
    data: resources.resumeDrift.data,
    acknowledgment: ack.acknowledgment,
    path: url.path,
    resumeTarget: resources.resume.data?.targetDir,
  });

interface FormCoreDeps {
  readonly url: UrlState;
  readonly setUrl: ScanFormDeps["setUrl"];
  readonly resources: ReturnType<typeof useScanResources>;
  readonly streams: ReturnType<typeof useStreamSelection>;
  readonly ack: ReturnType<typeof useDriftAcknowledgment>;
  readonly reveal: boolean;
  readonly deps: ScanFormDeps;
}

const useFormCore = ({ url, setUrl, resources, streams, ack, reveal, deps }: FormCoreDeps) => {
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
  const status = statusPart({
    url,
    options: resources.streamOptions.data?.options ?? [],
    submission,
    loading: resources.streamOptions.loading,
    drift,
    driftError: resources.resumeDrift.error,
  });
  return { defaults, drift, submission, status };
};

export const useScanForm = (deps: ScanFormDeps): ReturnType<typeof assembleResult> => {
  const { api, url, setUrl } = deps;
  const resources = useScanResources(api, url);
  const streams = useStreamSelection(setUrl);
  const ack = useDriftAcknowledgment(url);
  const [reveal, setReveal] = useState(false);
  useResumePrefill({ resources, url, setUrl, setOssTools: streams.setOssTools });
  const core = useFormCore({ url, setUrl, resources, streams, ack, reveal, deps });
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
