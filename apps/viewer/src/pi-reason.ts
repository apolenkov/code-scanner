/** Browser-safe labels for Pi path and review reason display. */
const PI_REASON_LABELS = {
  "full-mode": "Full Pi review",
  "agw-oss-finding": "AGW or OSS found a finding",
  "laya-threshold": "Laya score reached the Pi review threshold",
  "first-phase-uncertain": "The first stage could not assess the file",
  "pi-not-selected": "Not selected for Pi review",
  "pi-file-cap": "Pi file limit reached",
  "pi-disabled": "Pi review is disabled",
  "file-excluded": "The file was excluded from Pi review",
  "detector-skip": "Pi detector skipped the file",
  "scan-stopped": "The scan stopped before Pi review",
  "pi-error": "Pi review failed",
  "invalid-review-set": "Pi returned an invalid review set",
} as const;

type PiReasonCode = keyof typeof PI_REASON_LABELS;

export const isSafePiReason = (value: unknown): value is PiReasonCode =>
  typeof value === "string" &&
  Object.prototype.hasOwnProperty.call(PI_REASON_LABELS, value);

export const piReasonLabel = (value: unknown): string =>
  isSafePiReason(value) ? PI_REASON_LABELS[value] : "Unknown Pi reason";

const PI_REVIEW_REASON_LABELS = {
  supported: "Supported",
  "false-positive": "Likely false positive",
  "wrong-kind": "Wrong finding type",
  ambiguous: "Ambiguous",
  "insufficient-evidence": "Insufficient evidence",
} as const;

type PiReviewReasonCode = keyof typeof PI_REVIEW_REASON_LABELS;

export const isSafePiReviewReason = (
  value: unknown,
): value is PiReviewReasonCode =>
  typeof value === "string" &&
  Object.prototype.hasOwnProperty.call(PI_REVIEW_REASON_LABELS, value);

export const piReviewReasonLabel = (value: unknown): string =>
  isSafePiReviewReason(value)
    ? PI_REVIEW_REASON_LABELS[value]
    : "Unknown Pi review reason";
