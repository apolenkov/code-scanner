// Corp-TOML generation for gitleaks (spec detector-oss-rules: "gitleaks
// over the git-tracked set", design D4). gitleaks owns three kinds:
// credential-secret (default rules via extend.useDefault),
// internal-domain and confidentiality-marker (our [[rules]]).
//
// TOML is written by hand, without a toml dependency: regexes go into
// basic strings — JSON.stringify produces exactly the escapes TOML
// requires (", \, C0 controls as \uXXXX) except DEL, which JSON keeps
// raw but TOML forbids unescaped. Apostrophes need no escaping at all,
// so any run incl. ''' survives verbatim.

/** Emits a TOML basic string. JSON.stringify escapes everything TOML
 * forbids raw — ", \, and U+0000–U+001F — except U+007F (DEL): JSON
 * leaves it, TOML rejects it, so it is patched to the \u007F escape. */
const tomlBasicString = (value: string): string =>
  JSON.stringify(value).replaceAll("\x7F", String.raw`\u007f`);

/** Escapes regex metacharacters for a literal domain/phrase. */
const escapeRegex = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Spaces in marker phrases become \s+ (markers with any indentation). */
const escapePhrase = (literal: string, whitespace = String.raw`\s+`): string =>
  escapeRegex(literal).replaceAll(/ +/g, whitespace);

const DOMAIN_RULE_ID = "corp-internal-domain";
const MARKER_RULE_ID = "corp-confidentiality-marker";

/** RuleID → finding kind — the explicit, literal contract;
 * every other rule is a default-gitleaks one → credential-secret. */
export const GITLEAKS_RULE_KIND = {
  "corp-internal-domain": "internal-domain",
  "corp-confidentiality-marker": "confidentiality-marker",
} as const;

export const DEFAULT_MARKERS: readonly string[] = [
  "коммерческая тайна",
  "коммерческая тайна и охраняемая законом",
  "конфиденциально",
  "строго конфиденциально",
  "для внутреннего использования",
  "для служебного пользования",
  "internal use only",
  "do not distribute",
  "proprietary and confidential",
  "trade secret",
  "trade secrets",
  "конфиденциальный характер",
  "конфиденциального характера",
  "конфиденциальному характеру",
  "конфиденциальным характером",
  "конфиденциальном характере",
  "конфиденциальная информация",
  "конфиденциальной информации",
  "конфиденциальную информацию",
  "конфиденциальной информацией",
];

const domainRegex = (domains: readonly string[]): string => {
  const alternation = domains.map(escapeRegex).join("|");
  // Go's word boundary is ASCII-only, so other letters need an explicit delimiter outside the captured
  // host. The boundary comes first: it takes no character, and the next host in a list keeps its own.
  const host = String.raw`(?:[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*\.)*(?:${alternation})(?::\d+)?`;
  return String.raw`(?im)(?:\b|^|[^\p{L}\p{M}\p{N}_])(${host})(?:\b|$|[^\p{L}\p{M}\p{N}_])`;
};

const markerAlternation = (markers: readonly string[], whitespace?: string): string =>
  markers
    .toSorted((left, right) => right.length - left.length)
    .map((marker) => escapePhrase(marker, whitespace))
    .join("|");

const punctuationMarkers = (markers: readonly string[]): readonly string[] =>
  markers.filter((marker) => /^[^\p{L}\p{M}]/u.test(marker));

const markerRegex = (markers: readonly string[]): string => {
  const all = markerAlternation(markers);
  const punctuation = punctuationMarkers(markers);
  if (punctuation.length === 0) return String.raw`(?im)(${all})(?:$|[^\p{L}\p{M}])`;
  // RE2 has no lookahead. Capture a whole run of adjacent markers when
  // the next marker itself begins with the current one's delimiter.
  // The report splits the validated run without consuming delimiters.
  const adjacent = String.raw`(?:${markerAlternation(punctuation)}|[^\p{L}\p{M}](?:${all}))*`;
  return String.raw`(?im)((?:${all})${adjacent})(?:$|[^\p{L}\p{M}])`;
};

/** Same literal alternatives as RE2, with a non-consuming boundary.
 * Go's \s spans only these ASCII whitespace characters. */
export const adjacentMarkerMatcher = (markers: readonly string[]): RegExp | undefined => {
  const nonempty = safeValues(markers);
  if (punctuationMarkers(nonempty).length === 0) return undefined;
  const all = markerAlternation(nonempty, String.raw`[\t\n\f\r ]+`);
  return new RegExp(String.raw`(?:${all})(?=$|[^\p{L}\p{M}])`, "gimu");
};

/** Only empty/whitespace values are dropped — they degenerate the
 * alternation to "match everywhere". Everything else survives through
 * the basic string: any run of apostrophes is verbatim, and
 * control characters ride as \uXXXX escapes (verified against the
 * installed gitleaks). */
const safeValues = (values: readonly string[]): readonly string[] =>
  values.filter((value) => value.trim() !== "");

const ruleSection = (id: string, description: string, regex: string): readonly string[] => [
  "",
  "[[rules]]",
  `id = ${JSON.stringify(id)}`,
  `description = ${JSON.stringify(description)}`,
  "secretGroup = 1",
  `regex = ${tomlBasicString(regex)}`,
];

/**
 * gitleaks TOML config: default secret rules + two corporate ones.
 * The domain rule also catches subdomains with Unicode labels;
 * boundaries are non-letter so `notnorthwind.example` does not count.
 */
export const buildGitleaksConfig = (
  domains: readonly string[],
  markers: readonly string[],
): string => {
  // Empty list → the rule is not emitted: an empty alternation `(?:)`
  // would match every position of every file.
  const safeDomains = safeValues(domains);
  const safeMarkers = safeValues(markers);
  return [
    "[extend]",
    "useDefault = true",
    ...(safeDomains.length === 0
      ? []
      : ruleSection(
          DOMAIN_RULE_ID,
          "Corporate/internal domain reference",
          domainRegex(safeDomains),
        )),
    ...(safeMarkers.length === 0
      ? []
      : ruleSection(
          MARKER_RULE_ID,
          "Confidentiality / trade-secret marker",
          markerRegex(safeMarkers),
        )),
    "",
  ].join("\n");
};
