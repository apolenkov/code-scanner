/** Plain-language explanations per finding kind (inspector Why/Do).
 * Only static copy lives here — no raw values, no excerpt recovery. */

interface FindingExplanation {
  readonly why: string;
  readonly fix: string;
}

const EXPLANATIONS: Readonly<Record<string, FindingExplanation>> = {
  "person-name": {
    why: "Looks like a real person's name. Names in shared code or logs can identify someone.",
    fix: "Check whether it is test data or a real person; replace or remove before sharing.",
  },
  "internal-domain": {
    why: "Looks like an internal host or domain that reveals infrastructure layout.",
    fix: "Check whether the name is public; replace with an example domain before sharing.",
  },
  "credential-secret": {
    why: "Looks like a password, token, or key. Secrets in the repo can be reused by anyone with access.",
    fix: "Revoke the credential, remove it from history, and move it to a secret store.",
  },
  "confidentiality-marker": {
    why: "A confidentiality label marks this content as restricted distribution.",
    fix: "Confirm the audience is allowed to see it; remove the marker content before wider sharing.",
  },
  "agw-entity": {
    why: "Looks like sensitive data flagged by the privacy service.",
    fix: "Open the line to verify, then mask or remove it before sharing.",
  },
  "classifier-sensitive": {
    why: "A classifier flagged this file as sensitive in an earlier scan.",
    fix: "Open the file to verify, then mask or remove the sensitive part before sharing.",
  },
  "personal-data": {
    why: "Looks like personal data such as contact or identity details.",
    fix: "Check whether it belongs to a real person; mask or remove it before sharing.",
  },
  "corporate-sensitive": {
    why: "Looks like non-public corporate information.",
    fix: "Confirm it is approved for this audience; remove it before wider sharing.",
  },
};

/** Human explanation for a finding kind, with a detector fallback. */
export const explainKind = (
  kind: string,
  detector = "the scanner",
): FindingExplanation =>
  EXPLANATIONS[kind] ?? {
    why: `Reported by ${detector}; open the line to verify.`,
    fix: "Open the line to verify; mask or remove it before sharing.",
  };

const MASK_LENGTH_PATTERN = /\[(\d+)\]\s*$/;

/** Length suffix of a masked excerpt (`ab…yz [12]` → 12). */
export const maskLengthOf = (excerpt: string): number | null => {
  const match = MASK_LENGTH_PATTERN.exec(excerpt);
  return match?.[1] === undefined ? null : Number(match[1]);
};
