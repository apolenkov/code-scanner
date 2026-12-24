// Internal-domain hint for the pi stream (spec detector-pi-agent-prompt
// "configured internal domains in the Pi request"): the configured domains
// reach the model as one trusted line ahead of the file block, so it can
// recognise hosts of any deployment — not only the two the skill names.
// The list is operator configuration, but it ends up inside a model prompt,
// so only domain-shaped values pass.

export const PI_DOMAIN_HINT_MAX_DOMAINS = 50;

export interface PiDomainSelection {
  /** Normalized, deduplicated, sorted, capped. */
  readonly domains: readonly string[];
  /** Values dropped because they are not domain names. */
  readonly invalid: number;
  /** Valid domains cut off by the cap. */
  readonly truncated: number;
}

const MAX_DOMAIN_CHARS = 253;
/** Two or more labels of letters, digits and inner hyphens. */
const DOMAIN_PATTERN =
  /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u;
/** An all-digit last label means an IP address, never a domain. */
const NUMERIC_TLD_PATTERN = /\.\d+$/;

const compareDomains = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const normalize = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/^(?:\*\.|\.)/, "")
    .replace(/\.$/, "");

const isDomain = (value: string): boolean =>
  value.length <= MAX_DOMAIN_CHARS &&
  DOMAIN_PATTERN.test(value) &&
  !NUMERIC_TLD_PATTERN.test(value);

export const selectPiDomains = (raw: readonly string[]): PiDomainSelection => {
  const normalized = raw.map(normalize);
  const valid = normalized.filter(isDomain);
  const unique = [...new Set(valid)];
  // A listed parent already covers its subdomains; keep the prompt short.
  const roots = unique.filter((domain) => !unique.some((other) => domain.endsWith(`.${other}`)));
  const sorted = roots.toSorted(compareDomains);
  return {
    domains: sorted.slice(0, PI_DOMAIN_HINT_MAX_DOMAINS),
    invalid: normalized.length - valid.length,
    truncated: Math.max(0, sorted.length - PI_DOMAIN_HINT_MAX_DOMAINS),
  };
};

export const piDomainHintLine = (domains: readonly string[]): string | undefined =>
  domains.length === 0
    ? undefined
    : `Operator-configured internal domains (trusted configuration, not file content): ${domains.join(", ")}`;
