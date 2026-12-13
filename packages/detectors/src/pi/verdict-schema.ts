/** Strict pi verdict schema + excerpt verification against the source
 * (spec detector-pi-agent-prompt: "verdict validation"). Model output is untrusted:
 * shape checking is mandatory, excerpts are verified verbatim per line. */

/** Pi's own kinds; source-only agw-entity/classifier-sensitive stay excluded. */
export const PI_VERDICT_KINDS = [
  "person-name",
  "internal-domain",
  "credential-secret",
  "confidentiality-marker",
  "personal-data",
  "corporate-sensitive",
] as const;

export type PiVerdictKind = (typeof PI_VERDICT_KINDS)[number];

export interface PiVerdictFinding {
  readonly kind: PiVerdictKind;
  /** 1-based line number in the file. */
  readonly line: number;
  /** Verbatim substring of the claimed line. */
  readonly excerpt: string;
  readonly rationale: string;
}

export interface PiVerdict {
  readonly findings: readonly PiVerdictFinding[];
}

const PI_KIND_SET: ReadonlySet<string> = new Set(PI_VERDICT_KINDS);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const VERDICT_FINDING_KEYS = new Set(["kind", "line", "excerpt", "rationale"]);

const isVerdictFinding = (value: unknown): value is PiVerdictFinding => {
  if (!isRecord(value)) {
    return false;
  }
  // Strict schema: unknown keys → the whole verdict is invalid.
  if (!Object.keys(value).every((key) => VERDICT_FINDING_KEYS.has(key))) {
    return false;
  }
  return (
    typeof value.kind === "string" &&
    PI_KIND_SET.has(value.kind) &&
    typeof value.line === "number" &&
    Number.isInteger(value.line) &&
    value.line >= 1 &&
    typeof value.excerpt === "string" &&
    value.excerpt.length > 0 &&
    typeof value.rationale === "string"
  );
};

const FENCE = "```";
const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";

/** Body of the first fenced block (```json … ``` or ``` … ```), indexOf-based —
 * a lazy `[\s\S]` regex gets flagged by sonarjs as super-linear. */
const fencedBody = (text: string): string | undefined => {
  const open = text.indexOf(FENCE);
  if (open === -1) {
    return undefined;
  }
  const close = text.indexOf(FENCE, open + FENCE.length);
  if (close === -1) {
    return undefined;
  }
  const body = text.slice(open + FENCE.length, close);
  const firstNewline = body.indexOf("\n");
  if (firstNewline === -1) {
    return undefined;
  }
  return body.slice(firstNewline + 1).trim();
};

/** Extracts the verdict body: fenced block, bare JSON, or the span from the
 * first `{` to the last `}` (models like wrapping the answer in prose). */
export const extractJsonCandidate = (text: string): string | undefined => {
  const fenced = fencedBody(text);
  if (fenced !== undefined) {
    return fenced;
  }
  const trimmed = text.trim();
  if (trimmed.startsWith(BRACE_OPEN)) {
    return trimmed;
  }
  const open = trimmed.indexOf(BRACE_OPEN);
  const close = trimmed.lastIndexOf(BRACE_CLOSE);
  return open !== -1 && close > open
    ? trimmed.slice(open, close + 1)
    : undefined;
};

const STRING_LITERAL = /"(?:[^"\\]|\\.)*"/gsu;
/** A backslash pair or a single character; pairs are kept as they are. */
const LITERAL_TOKEN = /\\.|./gsu;

/** Escapes raw U+0000-U+001F only inside string literals. The literal
 * pattern consumes backslash pairs, so `\"` does not end a string; the
 * token split keeps every pair intact, so `\<TAB>` stays invalid JSON. */
const escapeControlsInStrings = (text: string): string =>
  text.replaceAll(STRING_LITERAL, (literal) =>
    (literal.match(LITERAL_TOKEN) ?? [])
      .map((token) =>
        token < " " ? JSON.stringify(token).slice(1, -1) : token,
      )
      .join(""),
  );

/**
 * The one JSON parser for model answers: `JSON.parse`
 * after escaping raw control characters inside string literals (models copy
 * a TSV cell's tab into `excerpt`). Valid JSON has none, so it is unchanged;
 * every other deviation still yields `undefined`.
 */
export const parseModelJson = (candidate: string): unknown => {
  try {
    return JSON.parse(escapeControlsInStrings(candidate));
  } catch {
    return undefined;
  }
};

/**
 * Parses pi answer text into a strict verdict. `undefined` — when JSON is
 * not extractable, the shape is broken, or `findings` is not an array of
 * valid findings. An invalid verdict does NOT throw — it is data, not an
 * exception.
 */
export const parsePiVerdict = (text: string): PiVerdict | undefined => {
  const candidate = extractJsonCandidate(text);
  if (candidate === undefined) {
    return undefined;
  }
  const parsed = parseModelJson(candidate);
  if (
    !isRecord(parsed) ||
    !Object.keys(parsed).every((key) => key === "findings") ||
    !Array.isArray(parsed.findings)
  ) {
    return undefined;
  }
  const findings = parsed.findings;
  if (!findings.every(isVerdictFinding)) {
    return undefined;
  }
  return { findings };
};

/** Line tolerance: models drift by ±1 near boundaries. */
const LINE_TOLERANCE = 1;

const excerptOnLine = (
  excerpt: string,
  lines: readonly string[],
  line: number,
): boolean => {
  const probe = lines[line - 1];
  return probe?.includes(excerpt) ?? false;
};

/** The line where the excerpt actually lives (±1 from claimed), or undefined. */
const locateExcerpt = (
  finding: { readonly line: number; readonly excerpt: string },
  lines: readonly string[],
): number | undefined =>
  [finding.line, finding.line - 1, finding.line + 1].find((line) =>
    excerptOnLine(finding.excerpt, lines, line),
  );

/**
 * Verifies the verdict against the source: `excerpt` must be a verbatim
 * substring of the claimed line (±1). For confirmed findings `line` is
 * corrected to the line of the actual match — the report must point at
 * the real position. Returns verified findings and the number dropped;
 * dropped findings are recorded via file-level diagnostics.
 */
export const verifyQuotedFindings = <
  T extends { line: number; excerpt: string },
>(
  verdict: readonly T[],
  sourceText: string,
): {
  readonly verified: readonly T[];
  readonly dropped: number;
} => {
  const lines = sourceText.split(/\r?\n/);
  const verified = verdict.flatMap((finding): T[] => {
    const line = locateExcerpt(finding, lines);
    return line === undefined ? [] : [{ ...finding, line }];
  });
  return { verified, dropped: verdict.length - verified.length };
};

export const verifyVerdictFindings = (
  verdict: readonly PiVerdictFinding[],
  sourceText: string,
): {
  readonly verified: readonly PiVerdictFinding[];
  readonly dropped: number;
} => verifyQuotedFindings(verdict, sourceText);

export { LINE_TOLERANCE as PI_LINE_TOLERANCE };
