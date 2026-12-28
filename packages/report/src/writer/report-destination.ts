// Reuse only an actual report, never a user's similarly named artifacts.
import type { Dirent } from "node:fs";
import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

export const FINDINGS_SCHEMA_VERSION = 2;

const MARKER = "findings.json";

const ARTIFACTS = new Set([
  "index.html",
  MARKER,
  "summary.json",
  "remediation-plan.md",
  "fix-request.md",
  "findings.sarif",
]);

const PI_COUNTS = [
  "eligible",
  "selected",
  "checked",
  "notSelected",
  "errors",
  "technicalSkipped",
  "calls",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCoverage = (value: unknown): boolean =>
  isRecord(value) &&
  (value.mode === "full" || value.mode === "triage") &&
  PI_COUNTS.every((key) => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0);

const PROVENANCE_FIELDS = [
  "providerId",
  "modelId",
  "modelRevision",
  "routeFingerprint",
  "detectorVersion",
  "contractVersion",
] as const;

const isProvenance = (value: unknown): boolean =>
  value === null ||
  (isRecord(value) && PROVENANCE_FIELDS.every((field) => typeof value[field] === "string"));

const isReportMarker = (value: unknown): boolean =>
  isRecord(value) &&
  value.schemaVersion === FINDINGS_SCHEMA_VERSION &&
  Array.isArray(value.findings) &&
  Array.isArray(value.files) &&
  isCoverage(value.piCoverage) &&
  isProvenance(value.piProvenance);

/** The existing report schema is the marker; no extra file or changed output
 * format. Read only a regular file, without following a substituted link. */
const hasReportMarker = async (dir: string): Promise<boolean> => {
  try {
    const handle = await open(
      join(dir, MARKER),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      return (
        (await handle.stat()).isFile() &&
        isReportMarker(JSON.parse(await handle.readFile("utf8")) as unknown)
      );
    } finally {
      await handle.close();
    }
  } catch {
    // An unreadable, missing or malformed marker never proves ownership.
    return false;
  }
};

const directoryEntries = async (dir: string): Promise<readonly Dirent[]> => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
};

/** Both the CLI preflight (before opening its local DB) and the writer
 * (before chmod/publish) use the same decision. The writer itself never
 * replaces findings.db; the CLI also guards that name before opening it. */
export const assertReportDestination = async (
  dir: string,
  { includeHistory = false }: { readonly includeHistory?: boolean } = {},
): Promise<void> => {
  const occupied = (await directoryEntries(dir)).filter(
    ({ name }) => ARTIFACTS.has(name) || (includeHistory && name === "findings.db"),
  );
  if (occupied.length === 0) return;
  if (
    occupied.every((entry) => entry.isFile()) &&
    occupied.some(({ name }) => name === MARKER) &&
    (await hasReportMarker(dir))
  )
    return;
  throw new Error("report destination is not a code-scanner report; choose a new output directory");
};
