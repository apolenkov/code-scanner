// Display labels and short tags for finding kinds, Pi statuses and streams.
const KIND_LABELS: Readonly<Record<string, string>> = {
  "person-name": "Person name",
  "internal-domain": "Internal domain",
  "credential-secret": "Credential or secret",
  "confidentiality-marker": "Confidentiality marker",
  "agw-entity": "Other sensitive data",
  "classifier-sensitive": "Classifier verdict",
  "personal-data": "Personal data",
  "corporate-sensitive": "Non-public corporate information",
};

const PI_STATUS_LABELS: Readonly<Record<string, string>> = {
  checked: "Pi checked",
  "not-selected": "Pi not selected",
  error: "Pi error",
  "technical-skip": "Pi technical skip",
};

const STREAM_LABELS: Readonly<Record<string, string>> = {
  agw: "AGW privacy service",
  pi: "Pi AI scanner",
  oss: "Open-source scanners",
  laya: "Laya classifier",
};

const ENGINE_LABELS: Readonly<Record<string, string>> = {
  gitleaks: "Gitleaks",
  fio: "FIO name matcher",
};

export const findingKindLabel = (kind: string): string => KIND_LABELS[kind] ?? kind;

export const piStatusLabel = (status: string): string =>
  PI_STATUS_LABELS[status] ?? `Pi status unknown (${status})`;

export const detectorStreamLabel = (stream: string): string =>
  Object.hasOwn(STREAM_LABELS, stream)
    ? (STREAM_LABELS[stream] ?? stream)
    : `Custom stream (${stream})`;

export const findingEngineLabel = (engine: string): string => ENGINE_LABELS[engine] ?? engine;

const STREAM_TAGS: Readonly<Record<string, string>> = {
  agw: "Anonymization gateway",
  pi: "Pi",
  oss: "OSS",
  laya: "Laya",
};

/** Short tag used identically in lists, details, coverage and the dashboard. */
export const streamTag = (stream: string): string =>
  Object.hasOwn(STREAM_TAGS, stream) ? (STREAM_TAGS[stream] ?? stream) : stream;

/** Built-in streams in display order; anything else is a custom stream. */
export const BUILTIN_STREAMS: readonly string[] = ["agw", "oss", "pi"];

/** "1 finding" / "N findings". */
export const findingCountLabel = (count: number): string =>
  `${String(count)} finding${count === 1 ? "" : "s"}`;
