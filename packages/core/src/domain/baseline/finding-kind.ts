/** Catch-all kind for AGW entities outside the four subject groups
 * (spec finding-model: "four kind groups"). */
const AGW_ENTITY_KIND = "agw-entity";

/** Finding kinds: the four subject groups, generic AGW fallback, the
 * `classifier-sensitive` kind (obsolete: written only by the removed Laya
 * stream, kept so old reports and history still read), and two additional Pi
 * categories (spec: eight). */
export const FINDING_KINDS = [
  "person-name",
  "internal-domain",
  "credential-secret",
  "confidentiality-marker",
  AGW_ENTITY_KIND,
  "classifier-sensitive",
  "personal-data",
  "corporate-sensitive",
] as const;

export type FindingKind = (typeof FINDING_KINDS)[number];

export const DETECTOR_IDS = ["agw", "pi", "oss"] as const;

/** Stream removed by ADR 0009. Its id stays valid in stored data (see
 * DETECTOR_ID_PATTERN) and is reserved from custom detectors, but it can no
 * longer be selected for a scan. */
export const REMOVED_STREAM_ID = "laya";
export const REMOVED_STREAM_MESSAGE = `stream "${REMOVED_STREAM_ID}" was removed (ADR 0009)`;

export type BuiltinDetectorId = (typeof DETECTOR_IDS)[number];

/** Default stream set — the local `oss` stream only (spec cli-contract,
 * "external check off by default"). External-service streams and
 * config-declared custom detectors are opt-in via `--streams`. */
export const DEFAULT_DETECTOR_IDS = ["oss"] as const;

/** Built-in streams that call an external service. */
export const EXTERNAL_DETECTOR_IDS = ["agw", "pi"] as const;

/** Stream identity: a builtin id or a config-declared custom-detector id
 * (spec detector-custom — `customDetectors[].id`, e.g. "corpcheck"). The
 * `string & {}` keeps builtin literals visible to autocomplete while
 * admitting arbitrary validated config ids. */
export type DetectorId = BuiltinDetectorId | (string & {});

/** A persisted/stream-visible detector id is a bare token — the shape
 * customDetectors[].id is validated to; used to gate untrusted rows at
 * read boundaries (cache envelope, history detector_ids_json). */
export const DETECTOR_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export const isDetectorId = (value: unknown): value is DetectorId =>
  typeof value === "string" && DETECTOR_ID_PATTERN.test(value);

/** OSS sub-tools selectable under the `oss` stream — the dashboard
 * renders them as sub-checkboxes (spec dashboard-history-streams: stream
 * checkboxes). The order is fixed: it is the canonical/display order. */
export const OSS_TOOLS = ["gitleaks", "fio"] as const;

export type OssTool = (typeof OSS_TOOLS)[number];

/** Untrusted `ossTools` entries (persisted request snapshots are plain
 * string lists) narrow through this gate — an entry outside OSS_TOOLS
 * must fail the boundary, not flow into a stream key or config. */
export const isOssTool = (value: unknown): value is OssTool =>
  typeof value === "string" && (OSS_TOOLS as readonly string[]).includes(value);

export const CONFIDENCES = ["low", "medium", "high"] as const;

export type Confidence = (typeof CONFIDENCES)[number];

export const SEVERITIES = ["low", "medium", "high"] as const;

export type Severity = (typeof SEVERITIES)[number];

/**
 * Normalizes a AGW substitution type (`{{TYPE:n}}`) into FindingKind.
 * Only PERSON has its own kind; all other and unknown types yield
 * `agw-entity`.
 */
export const kindFromAgwType = (agwType: string): FindingKind =>
  agwType === "PERSON" ? "person-name" : AGW_ENTITY_KIND;
