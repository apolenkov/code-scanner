import type { RunOutcome } from "@codescan/core";
// Types shared by the portable report and the viewer model.
import type { FileVerdict, Finding, PiCoverageSummary, StreamCoverage } from "@codescan/core";

// Shapes the portable report shares with the scanner are the core types,
// re-exported so viewer consumers keep one import surface.
export type { PiCoverageSummary };

export type CatalogCoverage = StreamCoverage;

export type CoverageByStream = Readonly<Record<string, CatalogCoverage>>;

export type PiFileStatus = "checked" | "not-selected" | "error" | "technical-skip";

export interface PiProvenanceSummary {
  readonly providerId: string;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly routeFingerprint: string;
  readonly detectorVersion: string;
  readonly contractVersion: string;
}

export interface PiReviewDisplay {
  readonly sourceId: string;
  readonly findingId: string;
  readonly sourceDetector: string;
  readonly verdict: "confirm" | "dispute" | "uncertain";
  readonly reason: string;
  readonly span: { readonly startLine: number; readonly endLine: number };
  readonly provenance: PiProvenanceSummary;
}

export type ViewerFinding = Finding & {
  readonly piReviews?: readonly PiReviewDisplay[];
};

export type ViewerFile = FileVerdict & {
  readonly tools?: Readonly<Record<string, string>>;
  readonly sha256?: string;
  readonly piStatus?: PiFileStatus;
  readonly piReason?: string;
};

export interface ReportData {
  readonly schemaVersion: number;
  readonly findings: readonly ViewerFinding[];
  readonly files: readonly ViewerFile[];
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
  readonly summary?: {
    readonly outcome?: RunOutcome;
    readonly target?: string;
    readonly generatedAt?: string;
    readonly reveal?: boolean;
    readonly excerptMode?: "masked" | "revealed" | "not-stored";
    readonly coverage?: CoverageByStream;
    readonly counts?: Record<string, unknown>;
  };
}
