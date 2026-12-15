/** Pi skill-invocation contract for the pi stream (spec detector-pi-agent:
 * "tool-less spawn contract"). Each file is scanned by exactly one explicit
 * `/skill:code-secret-scan` command — the repository-owned skill is loaded
 * via `--skill` while discovery stays off (`--no-skills`). pi expands the
 * command into the skill body plus the argument text — the file itself
 * (every line numbered), wrapped in markers. pi `.trim()`s the argument,
 * so the markers are what keep leading/trailing blank lines — and
 * therefore line numbering — intact. */

/** Skill name — must match the frontmatter `name` in code-secret-scan.md. */
export const PI_SKILL_NAME = "code-secret-scan";

/** Delimiters of the file body inside the skill argument. The file is
 * everything between the begin-marker line and the end-marker line; the
 * marker lines themselves are not file content. */
export const PI_FILE_BEGIN_MARKER = "<<<CODE-SCAN-FILE-BEGIN>>>";
export const PI_FILE_END_MARKER = "<<<CODE-SCAN-FILE-END>>>";

/** Prefix shared by every block delimiter (`<<<CODE-SCAN-FILE-…`). */
const PI_MARKER_PREFIX = "<<<CODE-SCAN-FILE-";
/** Readable rewrite that can never match a delimiter. */
const NEUTRALIZED_MARKER_PREFIX = "(((CODE-SCAN-FILE-";

/** A scanned file must not be able to forge the block boundary: the marker
 * prefix inside file text is rewritten, so the model never sees a bare
 * delimiter in the content that could close the block early and turn the
 * rest of the file into instructions (prompt-injection guard, spec
 * detector-pi-agent-prompt). Only the marker token is touched — `>>>` shift
 * operators and other `<` runs stay byte-identical. A finding whose excerpt
 * contains the neutralized token no longer matches the source text and is
 * dropped by the excerpt check, by design. */
const neutralizeMarkers = (fileText: string): string =>
  fileText.split(PI_MARKER_PREFIX).join(NEUTRALIZED_MARKER_PREFIX);

/** The file as the model sees it: every line prefixed with
 * its 1-based number and a tab, wrapped in the stable markers. Models
 * miscount lines of unnumbered files by 2-3, so the numbers are given.
 * A window of a larger file (pi-windows.ts) numbers from its first line in
 * the file, so the verdict's `line` is absolute without any rebasing. */
const numberLines = (fileText: string, startLine: number): string =>
  fileText
    .split("\n")
    .map((line, index) => `${String(startLine + index)}\t${line}`)
    .join("\n");

const markedNumberedFile = (fileText: string, startLine: number): string =>
  `${PI_FILE_BEGIN_MARKER}\n${numberLines(neutralizeMarkers(fileText), startLine)}\n${PI_FILE_END_MARKER}`;

/** The operator's domain hint leads the argument, before the first marker:
 * file text only ever sits between markers, so it cannot pose as the hint. */
const withHint = (domainHint: string | undefined, body: string): string =>
  domainHint === undefined ? body : `${domainHint}\n\n${body}`;

/**
 * Builds the single user message for one pi run: `/skill:<name> <args>`
 * where args is the marker-wrapped, line-numbered file text. The space
 * after the skill name is load-bearing — pi cuts the argument text at the
 * first space — and the markers keep every line (and so the numbering)
 * intact through pi's argument trim.
 */
export const buildPiSkillInvocation = (
  fileText: string,
  domainHint?: string,
  startLine = 1,
): string =>
  `/skill:${PI_SKILL_NAME} ${withHint(domainHint, markedNumberedFile(fileText, startLine))}`;

/** Skill name — must match the frontmatter `name` in
 * code-secret-scan-batch.md. */
export const PI_BATCH_SKILL_NAME = "code-secret-scan-batch";

/** Batch markers carry the file's 1-based position: the answer's `file`
 * fields refer to it, so the numbering must be visible verbatim. */
const PI_BATCH_FILE_BEGIN = "<<<CODE-SCAN-FILE-BEGIN";
const PI_BATCH_FILE_END = "<<<CODE-SCAN-FILE-END";

const markedNumberedBatchFile = (index: number, fileText: string): string =>
  `${PI_BATCH_FILE_BEGIN} ${String(index)}>>>\n${numberLines(neutralizeMarkers(fileText), 1)}\n${PI_BATCH_FILE_END} ${String(index)}>>>`;

/**
 * One `/skill:code-secret-scan-batch` invocation carrying every file of a
 * sub-batch — each numbered (1..N in sub-batch order) and independently
 * line-numbered inside its own markers.
 */
export const buildPiBatchSkillInvocation = (
  fileTexts: readonly string[],
  domainHint?: string,
): string =>
  `/skill:${PI_BATCH_SKILL_NAME} ${withHint(
    domainHint,
    fileTexts.map((text, index) => markedNumberedBatchFile(index + 1, text)).join("\n\n"),
  )}`;
