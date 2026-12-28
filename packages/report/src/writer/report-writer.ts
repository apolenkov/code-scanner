// Writes all report artifacts atomically into the output directory.
import { randomUUID } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FileVerdict, Finding, MaskEdge, PiReportData } from "@codescan/core";

import { renderFixRequest } from "../render/fix-request.js";
import { renderRemediationPlan } from "../render/remediation.js";
import { renderSarif } from "../render/sarif.js";
import type { buildSummary } from "../render/summary.js";
import { stableStringify } from "./deterministic-json.js";
import { assertReportDestination, FINDINGS_SCHEMA_VERSION } from "./report-destination.js";

/** Report-directory writer (spec catalog-report: "report directory
 * contents"): deterministic findings.json, summary.json,
 * remediation-plan.md, fix-request.md, findings.sarif, index.html with
 * embedded data. */

export { FINDINGS_SCHEMA_VERSION } from "./report-destination.js";

/** Marker inside the viewer template where the report JSON is injected. */
export const REPORT_JSON_MARKER = "__REPORT_JSON__";

export interface ReportPayload {
  readonly findings: readonly Finding[];
  readonly files: readonly FileVerdict[];
  readonly summary: ReturnType<typeof buildSummary>;
  /** Built viewer index.html containing REPORT_JSON_MARKER. */
  readonly htmlTemplate: string;
  readonly target: string;
  /** Complete Pi report block — required: every v2 report states
   * its Pi coverage and provenance; `piProvenance` is
   * null only for a Pi-disabled run and an unattested revision stays the
   * literal "unknown". Emitted verbatim at the findings.json and
   * embedded-payload top level — per-file piStatus/piReason and
   * Finding.piReviews ride along on files/findings. */
  readonly pi: PiReportData;
  /** Excerpt mask width the scan used (spec finding-model): the plan, the
   * fix request and SARIF re-mask raw `--reveal` values at this width.
   * Absent means the default (2). Not part of `summary.json`. */
  readonly maskEdge?: MaskEdge | undefined;
}

const assertPiMetadataMatchesSummary = (payload: Pick<ReportPayload, "summary" | "pi">): void => {
  if (
    stableStringify(payload.summary.piCoverage) !== stableStringify(payload.pi.piCoverage) ||
    stableStringify(payload.summary.piProvenance) !== stableStringify(payload.pi.piProvenance)
  ) {
    throw new Error("summary Pi metadata must match report Pi data");
  }
};

/** findings.json: schemaVersion + findings + files + the full Pi
 * block; keys and order are deterministic (stableStringify). No
 * timestamps here — byte-identical output across runs would otherwise
 * break (spec "determinism"). */
const buildFindingsDocument = (payload: Pick<ReportPayload, "findings" | "files" | "pi">) => ({
  schemaVersion: FINDINGS_SCHEMA_VERSION,
  findings: payload.findings,
  files: payload.files,
  ...payload.pi,
});

export const findingsDocument = (
  payload: Pick<ReportPayload, "findings" | "files" | "pi">,
): ReturnType<typeof buildFindingsDocument> => buildFindingsDocument(payload);

/** Escape every `<` (plus U+2028/U+2029) as a JSON unicode escape — a bare
 * `</script` closes the tag and `<!--<script>` flips the parser into the
 * script-data double-escaped state, either of which breaks the viewer
 * (findings and paths carry arbitrary text). JSON meaning is unchanged. */
const escapeForInlineScript = (json: string): string =>
  json
    .replaceAll("<", String.raw`\u003c`)
    .replaceAll("\u2028", String.raw`\u2028`)
    .replaceAll("\u2029", String.raw`\u2029`);

/** Payload embedded into index.html: findings+files + summary — the viewer
 * renders its header (target/ts/counts) from a single document.
 * findings.json stays without summary (determinism). */
const embeddedDocument = (payload: ReportPayload) => {
  assertPiMetadataMatchesSummary(payload);
  return {
    ...findingsDocument(payload),
    summary: payload.summary,
  };
};

export const renderHtml = (payload: ReportPayload): string =>
  // Function replacer is mandatory: a string replacement would interpret
  // $-patterns ($&, $', $`, $1) inside finding excerpts and reintroduce
  // the unescaped template tail (incl. `</script>`).
  payload.htmlTemplate.replace(REPORT_JSON_MARKER, () =>
    escapeForInlineScript(stableStringify(embeddedDocument(payload))),
  );

/** Report dir/files hold masked findings — still sensitive (spec D9:
 * masked by default). 0700/0600 keep them readable by the owner only. */
const REPORT_DIR_MODE = 0o700;
const REPORT_FILE_MODE = 0o600;

const reportDocs = (payload: ReportPayload): readonly (readonly [string, string])[] => {
  const maskOptions = { reveal: payload.summary.reveal, maskEdge: payload.maskEdge };
  return [
    ["findings.json", stableStringify(findingsDocument(payload))],
    ["summary.json", stableStringify(payload.summary)],
    ["remediation-plan.md", renderRemediationPlan(payload.findings, payload.target, maskOptions)],
    ["fix-request.md", renderFixRequest(payload.findings, payload.target, maskOptions)],
    [
      "findings.sarif",
      stableStringify(
        renderSarif({
          findings: payload.findings,
          target: payload.target,
          reveal: payload.summary.reveal,
          maskEdge: payload.maskEdge,
          pi: payload.pi,
        }),
      ),
    ],
    ["index.html", renderHtml(payload)],
  ];
};

const writeDoc = async (
  outDir: string,
  [name, content]: readonly [string, string],
): Promise<string> => {
  const path = join(outDir, name);
  // Same-dir tmp + rename: a crash mid-write can only strand a private
  // tmp file, never a truncated artifact, and the previous report keeps
  // its bytes until the replacement lands. The name carries a random
  // component and is created exclusively — a pre-planted file or
  // symlink at the tmp path is never followed or adopted. The mode is
  // pinned on the tmp before the rename — the published file is never
  // world-readable.
  const tmp = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, { flag: "wx", mode: REPORT_FILE_MODE });
    // writeFile.mode applies only at creation — chmod pins the rest.
    await chmod(tmp, REPORT_FILE_MODE);
    await rename(tmp, path);
  } catch (error) {
    // Unlink only a tmp this call created: a failed exclusive create
    // (EEXIST) means the name belongs to someone else's file — a foreign
    // lookalike or a concurrent invocation — and must be left alone.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
    throw error;
  }
  return path;
};

export const writeReport = async (
  outDir: string,
  payload: ReportPayload,
): Promise<readonly string[]> => {
  assertPiMetadataMatchesSummary(payload);
  await assertReportDestination(outDir);
  const docs = reportDocs(payload);
  await mkdir(outDir, { recursive: true, mode: REPORT_DIR_MODE });
  // Recheck after mkdir: a foreign artifact may have appeared in the meantime.
  await assertReportDestination(outDir);
  // mode at creation does not tighten an existing dir — chmod does.
  await chmod(outDir, REPORT_DIR_MODE);
  return Promise.all(docs.map((doc) => writeDoc(outDir, doc)));
};
