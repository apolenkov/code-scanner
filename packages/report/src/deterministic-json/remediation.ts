// Renders remediation-plan.md and shared markdown-safe finding formatting.
import type { Finding, FindingKind, MaskEdge } from "@codescan/core";
import { maskExcerpt } from "@codescan/core";

/** Generates remediation-plan.md (spec remediation-plan): one section per
 * kind with templated steps, grouped by file, severity desc, checkboxes.
 * The plan may leave the perimeter — NO plaintext values regardless of
 * --reveal: `reveal` excerpts arrive raw and are re-masked via
 * maskExcerpt(.., false); default-mode excerpts arrive masked already and
 * pass through verbatim (masking them again would garble "ab…yz [24]"
 * into "ab…4] [10]"). */

/** Canonical section order for kind-grouped artifacts (remediation-plan,
 * fix-request). */
export const KIND_ORDER: readonly FindingKind[] = [
  "credential-secret",
  "confidentiality-marker",
  "internal-domain",
  "person-name",
  "agw-entity",
  "classifier-sensitive",
  "personal-data",
  "corporate-sensitive",
];

/** Human titles per finding kind, shared by report artifacts. */
export const KIND_TITLES: Readonly<Record<FindingKind, string>> = {
  "credential-secret": "Credentials and secrets",
  "confidentiality-marker": "Confidentiality markers",
  "internal-domain": "Internal domains",
  "person-name": "Personal data (full names)",
  "agw-entity": "AGW entities (other types)",
  "classifier-sensitive": "Classifier verdict (laya)",
  "personal-data": "Other personal data",
  "corporate-sensitive": "Sensitive corporate information",
};

/** Per-kind remediation steps, shared by remediation-plan and fix-request. */
export const KIND_STEPS: Readonly<Record<FindingKind, readonly string[]>> = {
  "credential-secret": [
    "Revoke/rotate the value in the source system",
    "Move to vault/secret manager, remove from code",
    "Check git history for commits containing the value (rewrite/extract)",
    "Add a pre-commit/CI rule to prevent recurrence",
  ],
  "confidentiality-marker": [
    "Verify the document/file marking is correct",
    "Move the material to a restricted perimeter or remove the marker",
  ],
  "internal-domain": [
    "Replace the hardcoded domain with a configuration parameter",
    "Check whether internal topology context has leaked",
  ],
  "person-name": [
    "Remove the name or replace it with a pseudonym/role",
    "Verify the legitimacy of personal data in the repository",
  ],
  "agw-entity": ["Review the entity manually — the type is not classified automatically"],
  "classifier-sensitive": [
    "Review the flagged region — the classifier model suspects sensitive data",
    "If confirmed: remove or protect the sensitive content like other findings",
    "If a false positive: document the reason; the verdict is a model score",
  ],
  "personal-data": [
    "Remove or pseudonymize the personal data",
    "Verify the legal basis for storing it — a public contact is still personal data",
  ],
  "corporate-sensitive": [
    "Review the flagged content — non-public corporate information is sensitive even without a marking",
    "If confirmed: remove it or move it to a restricted perimeter",
  ],
};

const SEVERITY_RANK: Readonly<Record<string, number>> = {
  high: 0,
  medium: 1,
  low: 2,
};

/* v8 ignore next -- severity is a closed union and `low` is always in the
   table, so both fallbacks are unreachable defensive code */
const severityRank = (severity: string): number =>
  SEVERITY_RANK[severity] ?? SEVERITY_RANK.low ?? 2;

/** Dispatch: code span only for text that cannot break out of it — no
 * backtick (ends the span) and no control/line-separator char (C0, DEL,
 * C1 incl. NEL, U+2028/U+2029, Unicode format controls — each could hide,
 * reorder or split the line for the agent
 * reading raw markdown). Everything else takes the inert literal. */
const FORMAT_UNSAFE = /[\u2028\u2029\p{Cf}]/u;
const MD_UNSAFE = /[`\x00-\x1F\x7F-\x9F\u2028\u2029\p{Cf}]/u;

const HEX_RADIX = 16;
const ESCAPE_WIDTH = 4;
const BMP_MAX = 0xff_ff;

/** Chars allowed verbatim inside the literal: ASCII alphanumerics, spaces
 * and non-ASCII — none carry markdown meaning. Every ASCII punctuation
 * mark is escaped (GFM autolinks need `.`/`:`/`@`, comments `<`, emphasis
 * `*`/`_`/`~`, etc.) along with `"`, `\`, controls and the Unicode line
 * separators. */
// The upper block is safe except for the Unicode format/bidi controls: they
// reorder or hide the surrounding text in a renderer that treats them as
// inert whitespace, so they get the \uXXXX escape instead.
const LITERAL_SAFE =
  /[A-Za-z0-9 \u00A1-\u2027\u2029-\u202D\u202F-\u205F\u2065-\u2065\u206A-\uFEFF\uFF01-\uFFFF]/;

/** Inert one-line JSON string literal for hostile text: every escape is
 * \uXXXX, so no `\`-punctuation pair exists for a renderer to consume and
 * no ASCII markup survives — identical raw and rendered, and JSON.parse
 * decodes the exact original. Non-BMP formatting controls use escaped
 * surrogate pairs; other non-BMP chars stay literal. */
const unicodeEscape = (text: string): string =>
  text
    .split("")
    .map(
      (unit) => String.raw`\u${unit.charCodeAt(0).toString(HEX_RADIX).padStart(ESCAPE_WIDTH, "0")}`,
    )
    .join("");

const mdLiteral = (text: string): string =>
  `"${Array.from(text)
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return FORMAT_UNSAFE.test(ch) || (cp <= BMP_MAX && !LITERAL_SAFE.test(ch))
        ? unicodeEscape(ch)
        : ch;
    })
    .join("")}"`;

/** Repo-controlled text (file names, excerpts, target) can carry backticks
 * and control whitespace — verbatim interpolation would let a hostile file
 * name inject markdown structure or instruction text into artifacts that
 * get fed to agents. Safe text keeps the code-span convention; hostile text
 * is emitted as a single-line JSON literal with all markup-activating
 * characters escaped — inert for both renderers and LLM readers. */
export const mdInline = (text: string): string =>
  MD_UNSAFE.test(text) ? mdLiteral(text) : `\`${text}\``;

export interface MaskOptions {
  readonly reveal: boolean;
  readonly maskEdge?: MaskEdge | undefined;
}

const spanLabelOf = (finding: Finding): string => {
  const span = finding.span;
  if (span === undefined) {
    return "file";
  }
  return span.startLine === span.endLine
    ? `L${String(span.startLine)}`
    : `L${String(span.startLine)}-L${String(span.endLine)}`;
};

const itemLine = (finding: Finding, path: string, options: MaskOptions): string => {
  const span = spanLabelOf(finding);
  const masked = options.reveal
    ? maskExcerpt(finding.excerpt, false, options.maskEdge)
    : finding.excerpt;
  const locator = mdInline(`${path}:${span}`);
  const excerpt = mdInline(masked);
  return `- [ ] ${locator} — ${excerpt} (id \`${finding.id}\`, ${finding.severity}/${finding.confidence}, det: ${finding.detectors.join("+")})`;
};

/* v8 ignore start -- Finding.paths is always non-empty (normalizeFinding
   seeds it with the context path), so the fallback is unreachable */
const firstPath = (finding: Finding): string => finding.paths[0] ?? "";
/* v8 ignore stop */

/** Checkbox items grouped per file — shared by remediation-plan and
 * fix-request: deterministic order (severity desc, then path, then line),
 * one `####` header per path. */
export const findingItemsByPath = (findings: readonly Finding[], options: MaskOptions): string => {
  const ordered = findings.toSorted(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      firstPath(a).localeCompare(firstPath(b)) ||
      (a.span?.startLine ?? 0) - (b.span?.startLine ?? 0),
  );
  const byPath = Map.groupBy(
    ordered.flatMap((finding) => finding.paths.map((path) => ({ path, finding }))),
    ({ path }) => path,
  );
  return Array.from(byPath.entries())
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(
      ([path, entries]) =>
        `\n#### ${mdInline(path)}\n${entries.map(({ finding }) => itemLine(finding, path, options)).join("\n")}`,
    )
    .join("\n");
};

interface SectionInput {
  readonly kind: FindingKind;
  readonly findings: readonly Finding[];
  readonly options: MaskOptions;
  readonly heading?: string;
}

/** One kind section for the remediation artifacts; `heading` varies by file. */
export const sectionFor = ({ kind, findings, options, heading = "##" }: SectionInput): string => {
  const steps = KIND_STEPS[kind].map((step) => `  - ${step}`).join("\n");
  const items = findingItemsByPath(findings, options);
  return `${heading} ${KIND_TITLES[kind]} (\`${kind}\`) — ${String(findings.length)}\n\nSteps:\n${steps}\n${items}\n`;
};

export const renderRemediationPlan = (
  findings: readonly Finding[],
  target: string,
  options: MaskOptions,
): string => {
  const byKind = Map.groupBy(findings, (finding) => finding.kind);
  const sections = KIND_ORDER.filter((kind) => byKind.has(kind)).map((kind) =>
    sectionFor({ kind, findings: byKind.get(kind) ?? [], options }),
  );
  const header = [
    "# Trade-secret remediation plan",
    "",
    `Scan target: ${mdInline(target)}`,
    `Total findings: ${String(findings.length)}`,
    "",
    "> This plan contains no plaintext values: excerpts are masked even for",
    "> runs with `--reveal`. See findings.json (--reveal) or the sources at",
    "> path:line + id for the actual values.",
    "",
  ].join("\n");
  return `${header}\n${sections.join("\n")}`;
};
