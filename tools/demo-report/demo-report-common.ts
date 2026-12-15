// Shared report types and value guards for demo report validation.
import type { DemoMode } from "../core-agw/demo-config.js";

export type JsonRecord = Record<string, unknown>;

export interface DemoRunSummaryInput {
  readonly mode: DemoMode;
  readonly gitSha: string;
  readonly expectedPaths: readonly string[];
  readonly contentGroupCount: number;
  readonly pathHashes: Readonly<Record<string, string>>;
  readonly requireOssHits?: boolean;
  readonly requirePiCall?: boolean;
  readonly summary: unknown;
  readonly findingsDocument: unknown;
}

export interface ValidatedDemoReport {
  readonly counts: JsonRecord;
  readonly coverage: JsonRecord;
  readonly piCoverage?: JsonRecord;
  readonly piProvenance: JsonRecord | null;
  readonly fileFindings: readonly JsonRecord[];
  readonly filesByPath: ReadonlyMap<string, JsonRecord>;
  readonly usage: JsonRecord;
  readonly detectorVersions: readonly string[];
  readonly configHash?: string;
}

export const reportRecord = (value: unknown): JsonRecord | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;

export const reportNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

export const reportString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

export const reportRecords = (value: unknown): readonly JsonRecord[] =>
  Array.isArray(value)
    ? value.flatMap((item) => {
        const parsed = reportRecord(item);
        return parsed === undefined ? [] : [parsed];
      })
    : [];

export const reportStrings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
