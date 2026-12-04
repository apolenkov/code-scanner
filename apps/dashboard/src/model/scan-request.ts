import type {
  CreateScanRequest,
  DriftInfo,
  StreamOption,
} from "../api/types.js";
import { nextDeadline } from "./deadline.js";
import type { UrlState } from "./url-state.js";

interface ScanForm {
  readonly url: UrlState;
  readonly ossTools: readonly string[];
  readonly reveal: boolean;
  readonly driftReady: boolean;
  readonly drifted: boolean;
  readonly driftAcknowledged: boolean;
}

export const hasDrift = (drift: DriftInfo): boolean =>
  drift.headThen === null ||
  drift.headNow === null ||
  drift.headThen !== drift.headNow ||
  drift.filesAdded + drift.filesRemoved + drift.filesModified > 0;

export const submitDisabled = (
  busy: boolean,
  loading: boolean,
  resumeId: string | null,
  driftReady: boolean,
  driftError: Error | undefined,
  drifted: boolean,
  acknowledged: boolean,
): boolean =>
  busy ||
  loading ||
  (resumeId !== null &&
    (!driftReady || driftError !== undefined || (drifted && !acknowledged)));

export const scanFormError = (form: ScanForm): string | null => {
  if (!form.url.path?.trim().startsWith("/"))
    return "Enter an absolute path to the target directory.";
  if (form.url.streams.length === 0)
    return "Choose at least one detector stream.";
  if (form.url.streams.includes("oss") && form.ossTools.length === 0)
    return "Choose at least one OSS tool.";
  if (!form.driftReady) return "Could not check changes to the repository.";
  if (form.drifted && !form.driftAcknowledged)
    return "Confirm the repository changes before resuming.";
  return null;
};

export const scanRequestFor = (form: ScanForm): CreateScanRequest => ({
  targetDir: form.url.path?.trim() ?? "",
  streams: form.url.streams,
  ...(form.url.streams.includes("oss") ? { ossTools: form.ossTools } : {}),
  ...(form.url.deadline === null
    ? {}
    : {
        deadlineAt: nextDeadline(form.url.deadline, new Date()).toISOString(),
      }),
  ...(form.url.resume === null ? {} : { resumeFrom: form.url.resume }),
  ...(form.drifted && form.driftAcknowledged
    ? { acknowledgeDrift: true as const }
    : {}),
  ...(form.reveal ? { reveal: true } : {}),
});

/** A stream is selectable unless preflight explicitly failed it. */
const isStreamAvailable = (option: StreamOption): boolean =>
  option.preflight?.ok !== false;

export const availableStreamIds = (
  options: readonly StreamOption[],
): readonly string[] =>
  options.filter(isStreamAvailable).map((option) => option.id);

export const availableOssTools = (
  option: StreamOption | undefined,
): readonly string[] =>
  (option?.tools ?? []).filter(
    (tool) => option?.toolPreflight?.[tool]?.ok !== false,
  );

/** Selected ids split into runnable vs blocked by preflight. */
export const splitSelection = (
  selected: readonly string[],
  options: readonly StreamOption[],
): {
  readonly runnable: readonly string[];
  readonly blocked: readonly string[];
} => {
  const byId = new Map(options.map((option) => [option.id, option]));
  const runnable: string[] = [];
  const blocked: string[] = [];
  for (const id of selected) {
    const option = byId.get(id);
    if (option !== undefined && !isStreamAvailable(option)) blocked.push(id);
    else runnable.push(id);
  }
  return { runnable, blocked };
};

/** Honest Start hint: empty when every selected stream can run. */
export const startHint = (
  selected: readonly string[],
  options: readonly StreamOption[],
): string | undefined => {
  if (selected.length === 0) return undefined;
  const { runnable, blocked } = splitSelection(selected, options);
  if (blocked.length === 0) return undefined;
  if (runnable.length === 0)
    return `No available streams selected — ${blocked.join(", ")} ${blocked.length === 1 ? "is" : "are"} unavailable`;
  return `will run without: ${blocked.join(", ")}`;
};
