import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { writeReport } from "@codescan/report";

import { canonicalizeReportPath, dirsOverlap } from "../../preflight/report-paths.js";
import { loadHtmlTemplate } from "../../viewer-template.js";
import { UiApiError } from "../add-stream/api.js";
import type { UiExportResult } from "../cache-warning/dto.js";
import {
  createPortableHistory,
  finalizePortableHistory,
  persistPortableSummary,
  ReportExportError,
} from "./export-db.js";
import { readPortablePayload } from "./export-payload.js";

const DIRECTORY_MODE = 0o700;
const ARTIFACT_COUNT = 7;

const pathExists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT")
      return false;
    throw error;
  }
};

interface StageExportInput {
  readonly scanId: string;
  readonly stagingDir: string;
  readonly scratchDir: string;
  readonly historyPath: string | undefined;
}

const stageExport = async ({
  scanId,
  stagingDir,
  scratchDir,
  historyPath,
}: StageExportInput): Promise<void> => {
  const portablePath = await createPortableHistory({
    scanId,
    stagingDir,
    scratchDir,
    ...(historyPath === undefined ? {} : { historyPath }),
  });
  const payload = readPortablePayload(portablePath, scanId);
  persistPortableSummary(portablePath, scanId, payload.summary);
  await finalizePortableHistory(portablePath);
  await writeReport(stagingDir, {
    findings: payload.findings,
    files: payload.files,
    summary: payload.summary,
    pi: payload.pi,
    htmlTemplate: await loadHtmlTemplate(),
    target: payload.scan.targetDir,
  });
  if ((await readdir(stagingDir)).length !== ARTIFACT_COUNT) {
    throw new Error("export: report is missing required artifacts");
  }
};

/** @testOnly Portable-export unit contour. */
export const exportReport = async (
  scanId: string,
  outDir = join(process.cwd(), `code-scanner-export-${randomUUID()}`),
  options: { readonly historyPath?: string } = {},
): Promise<string> => {
  const finalDir = resolve(outDir);
  await mkdir(dirname(finalDir), { recursive: true, mode: DIRECTORY_MODE });
  if (await pathExists(finalDir)) {
    throw new ReportExportError("export-destination-exists", "export: destination already exists");
  }
  const scratchDir = await mkdtemp(join(tmpdir(), "code-scanner-export-"));
  try {
    await chmod(scratchDir, DIRECTORY_MODE);
    const stagingDir = await mkdtemp(join(dirname(finalDir), `.${basename(finalDir)}-`));
    try {
      await chmod(stagingDir, DIRECTORY_MODE);
      await stageExport({ scanId, stagingDir, scratchDir, historyPath: options.historyPath });
      await rename(stagingDir, finalDir);
      return finalDir;
    } finally {
      await rm(stagingDir, { recursive: true, force: true });
    }
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
};

const MANAGER_REPORT_FILES = [
  "index.html",
  "findings.json",
  "summary.json",
  "remediation-plan.md",
  "fix-request.md",
  "findings.sarif",
  "findings.db",
] as const;

/** Same boundary as the CLI scan: an explicit destination must be absolute
 * and must not be, or sit inside, the scanned target (canonical paths). */
const assertExportOutsideTarget = async (outDir: string, targetDir: string): Promise<void> => {
  if (!isAbsolute(outDir)) {
    throw new UiApiError("invalid-request", "outDir must be an absolute path");
  }
  const [destination, target] = await Promise.all([
    canonicalizeReportPath(outDir),
    canonicalizeReportPath(targetDir),
  ]);
  if (dirsOverlap(destination, target)) {
    throw new UiApiError("invalid-request", "report directory must be outside the scan target");
  }
};

export interface ExportManagerReportInput {
  readonly store: HistoryStore;
  readonly historyPath: string | undefined;
  readonly scanId: string;
  readonly outDir?: string | undefined;
}

/** Manager-facing portable report export: resolves the destination and
 * returns the fixed artifact list. */
export const exportManagerReport = async ({
  store,
  historyPath,
  scanId,
  outDir,
}: ExportManagerReportInput): Promise<UiExportResult> => {
  const scan = store.getScan(scanId);
  if (scan === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  const destination =
    outDir ?? join(dirname(scan.targetDir), `code-scanner-report-${randomUUID()}`);
  if (outDir !== undefined) {
    await assertExportOutsideTarget(outDir, scan.targetDir);
  }
  const exported = await exportReport(scanId, destination, {
    ...(historyPath === undefined ? {} : { historyPath }),
  });
  return { outDir: exported, files: [...MANAGER_REPORT_FILES] };
};
