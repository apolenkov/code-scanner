// The classifier-gate question set (spec pi-classifier-gate: score and
// questions). The wording is the `laya-questions-2` set from the removed
// Laya adapter, kept verbatim: the stage-0 measurement (ADR 0012) was
// taken with exactly these four questions, so any rewording invalidates
// the evidence and MUST bump the version below.

/** Question-set version — a component of the resume fingerprint. */
export const PI_GATE_QUESTIONS_VERSION = "laya-questions-2";

export const PI_GATE_CATEGORIES = [
  "personal",
  "credentials",
  "corporate",
  "marker",
] as const;

export type PiGateCategory = (typeof PI_GATE_CATEGORIES)[number];

/** One `noul` question per category; the file score is their maximum. */
export const PI_GATE_QUESTIONS: Readonly<Record<PiGateCategory, string>> = {
  personal:
    "Does this text contain personal data such as names, passport " +
    "numbers, birth dates, addresses or identifying information " +
    "about a person?",
  credentials:
    "Does this text contain credentials, secrets, API keys, " +
    "passwords or tokens?",
  corporate:
    "Does this text contain confidential corporate information such " +
    "as internal financials, trade secrets, unreleased product " +
    "details, contract terms or other business-sensitive information?",
  marker:
    "Does this text carry a confidentiality marking such as " +
    "commercial secret, internal use only, classified or " +
    "restricted distribution?",
};
