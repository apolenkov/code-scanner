import type { CreateScanRequest, DriftInfo, StreamOption } from "../../api/types.js";
import { nextDeadline } from "../catalog-model/deadline.js";
import type { UrlState } from "../tools-summary/url-state.js";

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

export interface SubmitState {
  readonly busy: boolean;
  readonly loading: boolean;
  readonly resumeId: string | null;
  readonly driftReady: boolean;
  readonly driftError: Error | undefined;
  readonly drifted: boolean;
  readonly acknowledged: boolean;
}

const resumeBlocked = (state: SubmitState): boolean =>
  !state.driftReady || state.driftError !== undefined || (state.drifted && !state.acknowledged);

export const submitDisabled = (state: SubmitState): boolean =>
  state.busy || state.loading || (state.resumeId !== null && resumeBlocked(state));

type FormRule = (form: ScanForm) => string | null;

const pathRule: FormRule = (form) =>
  form.url.path?.trim().startsWith("/") ? null : "Enter an absolute path to the target directory.";

const streamRule: FormRule = (form) =>
  form.url.streams.length === 0 ? "Choose at least one detector stream." : null;

const ossRule: FormRule = (form) =>
  form.url.streams.includes("oss") && form.ossTools.length === 0
    ? "Choose at least one OSS tool."
    : null;

const driftReadyRule: FormRule = (form) =>
  form.driftReady ? null : "Could not check changes to the repository.";

const driftAckRule: FormRule = (form) =>
  form.drifted && !form.driftAcknowledged
    ? "Confirm the repository changes before resuming."
    : null;

const FORM_RULES: readonly FormRule[] = [
  pathRule,
  streamRule,
  ossRule,
  driftReadyRule,
  driftAckRule,
];

export const scanFormError = (form: ScanForm): string | null =>
  FORM_RULES.map((rule) => rule(form)).find((message) => message !== null) ?? null;

const ossToolsField = (form: ScanForm): Partial<CreateScanRequest> =>
  form.url.streams.includes("oss") ? { ossTools: form.ossTools } : {};

const deadlineField = (deadline: string | null): Partial<CreateScanRequest> =>
  deadline === null ? {} : { deadlineAt: nextDeadline(deadline, new Date()).toISOString() };

const resumeField = (resume: string | null): Partial<CreateScanRequest> =>
  resume === null ? {} : { resumeFrom: resume };

const driftField = (form: ScanForm): Partial<CreateScanRequest> =>
  form.drifted && form.driftAcknowledged ? { acknowledgeDrift: true as const } : {};

const revealField = (reveal: boolean): Partial<CreateScanRequest> =>
  reveal ? { reveal: true } : {};

export const scanRequestFor = (form: ScanForm): CreateScanRequest => ({
  targetDir: form.url.path?.trim() ?? "",
  streams: form.url.streams,
  ...ossToolsField(form),
  ...deadlineField(form.url.deadline),
  ...resumeField(form.url.resume),
  ...driftField(form),
  ...revealField(form.reveal),
});

/** A stream is selectable unless preflight explicitly failed it. */
const isStreamAvailable = (option: StreamOption): boolean => option.preflight?.ok !== false;

export const availableStreamIds = (options: readonly StreamOption[]): readonly string[] =>
  options.filter(isStreamAvailable).map((option) => option.id);

export const availableOssTools = (option: StreamOption | undefined): readonly string[] =>
  (option?.tools ?? []).filter((tool) => option?.toolPreflight?.[tool]?.ok !== false);

/** Selected ids split into runnable vs blocked by preflight. */
export const splitSelection = (
  selected: readonly string[],
  options: readonly StreamOption[],
): {
  readonly runnable: readonly string[];
  readonly blocked: readonly string[];
} => {
  const byId = new Map(options.map((option) => [option.id, option]));
  const blocked = selected.filter((id) => {
    const option = byId.get(id);
    return option !== undefined && !isStreamAvailable(option);
  });
  const blockedSet = new Set(blocked);
  const runnable = selected.filter((id) => !blockedSet.has(id));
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
