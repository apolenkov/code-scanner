// Catalog summary panel with counts, coverage and Pi evidence.
import { PiPinStatus } from "../model/pin-status.js";
import type {
  CoverageByStream,
  PiCoverageSummary,
  PiProvenanceSummary,
  ReportData,
  ViewerFile,
  ViewerFinding,
} from "../model/report-data.js";
import { EngineCoverage } from "./engine-coverage.js";

const checkedVerdict = (file: ViewerFile): boolean =>
  file.verdict === "flagged" || file.verdict === "clean";

const incompleteFile = (file: ViewerFile): boolean =>
  file.verdict === "error" || file.verdict === "skipped";

const incompleteStreamChecks = (coverage: CoverageByStream): number =>
  Object.values(coverage).reduce((total, stream) => total + stream.skipped + stream.errors, 0);

const incompleteCount = (
  files: readonly ViewerFile[],
  coverage: CoverageByStream | undefined,
): number =>
  coverage !== undefined && Object.keys(coverage).length > 0
    ? incompleteStreamChecks(coverage)
    : files.filter(incompleteFile).length;

/** A Pi row of all zeros only says Pi was not part of this scan. */
const piWasUsed = (coverage: PiCoverageSummary): boolean =>
  coverage.eligible +
    coverage.selected +
    coverage.checked +
    coverage.errors +
    coverage.technicalSkipped +
    coverage.calls >
  0;

const PiProvenanceLine = ({ provenance }: { readonly provenance: PiProvenanceSummary }) => (
  <p aria-label="Pi model provenance" className="mt-2 text-xs text-zinc-400">
    Pi model: <code>{provenance.modelId}</code> · revision <code>{provenance.modelRevision}</code> ·
    contract <code>{provenance.contractVersion}</code>
  </p>
);

const hasProvenance = (
  provenance: PiProvenanceSummary | null | undefined,
): provenance is PiProvenanceSummary => provenance !== null && provenance !== undefined;

const formatTriageThreshold = (value: unknown): string =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value.toFixed(2)
    : "unknown";

const PiEvidenceSummary = ({
  coverage,
  provenance,
}: {
  readonly coverage?: PiCoverageSummary;
  readonly provenance?: PiProvenanceSummary | null;
}) => (
  <>
    {coverage !== undefined && piWasUsed(coverage) && (
      <div
        aria-label={`Pi mode: ${coverage.mode}`}
        className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-300"
      >
        <span className="font-medium text-zinc-200">Pi mode: {coverage.mode}</span>
        <span>Eligible: {coverage.eligible}</span>
        <span>Selected: {coverage.selected}</span>
        <span>Checked: {coverage.checked}</span>
        <span>Not selected: {coverage.notSelected}</span>
        <span>Errors: {coverage.errors}</span>
        <span>Technical skips: {coverage.technicalSkipped}</span>
        <span>Pi calls: {coverage.calls}</span>
        {coverage.mode === "triage" && (
          <span>Triage threshold: {formatTriageThreshold(coverage.threshold)}</span>
        )}
      </div>
    )}
    {hasProvenance(provenance) && <PiProvenanceLine provenance={provenance} />}
    <PiPinStatus provenance={provenance} />
  </>
);

const CatalogCounts = ({
  filesProcessed,
  findingCount,
  incompleteChecks,
}: {
  readonly filesProcessed: number;
  readonly findingCount: number;
  readonly incompleteChecks: number;
}) => (
  <dl className="flex flex-wrap gap-x-6 gap-y-2">
    <div className="flex items-baseline gap-2">
      <dt className="text-xs text-zinc-400">Files Processed</dt>
      <dd className="font-mono text-sm text-zinc-200">{filesProcessed}</dd>
    </div>
    <div className="flex items-baseline gap-2">
      <dt className="text-xs text-zinc-400">Findings</dt>
      <dd className="font-mono text-sm text-zinc-200">{findingCount}</dd>
    </div>
    <div className="flex items-baseline gap-2">
      <dt className="text-xs text-zinc-400">Incomplete Checks</dt>
      <dd className="font-mono text-sm text-zinc-200">{incompleteChecks}</dd>
    </div>
  </dl>
);

const SummaryEvidence = ({
  files,
  coverage,
  selectedStreams,
  piCoverage,
  piProvenance,
}: {
  readonly files: readonly ViewerFile[];
  readonly coverage?: CoverageByStream;
  readonly selectedStreams?: readonly string[];
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
}) => (
  <>
    <EngineCoverage coverage={coverage} files={files} selected={selectedStreams} />
    <PiEvidenceSummary
      {...(piCoverage === undefined ? {} : { coverage: piCoverage })}
      {...(piProvenance === undefined ? {} : { provenance: piProvenance })}
    />
  </>
);

interface CatalogSummaryProps {
  readonly selectedStreams?: readonly string[];
  readonly files: readonly ViewerFile[];
  readonly findings: readonly ViewerFinding[];
  readonly coverage?: CoverageByStream;
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
}

export const CatalogSummary = ({
  files,
  findings,
  coverage,
  piCoverage,
  piProvenance,
  selectedStreams,
}: CatalogSummaryProps): React.JSX.Element => {
  const filesProcessed = files.filter(checkedVerdict).length;
  const incompleteChecks = incompleteCount(files, coverage);

  return (
    <section aria-label="catalog summary" className="border-b border-zinc-800 px-4 py-2">
      <CatalogCounts
        filesProcessed={filesProcessed}
        findingCount={findings.length}
        incompleteChecks={incompleteChecks}
      />
      <SummaryEvidence
        files={files}
        {...(coverage === undefined ? {} : { coverage })}
        {...(selectedStreams === undefined ? {} : { selectedStreams })}
        {...(piCoverage === undefined ? {} : { piCoverage })}
        {...(piProvenance === undefined ? {} : { piProvenance })}
      />
    </section>
  );
};

/** CatalogSummary fed from a whole report (both panes use it). */
export const ReportCatalogSummary = ({
  report,
}: {
  readonly report: ReportData;
}): React.JSX.Element => (
  <CatalogSummary
    files={report.files}
    findings={report.findings}
    {...(report.summary?.coverage === undefined ? {} : { coverage: report.summary.coverage })}
    {...(report.piCoverage === undefined ? {} : { piCoverage: report.piCoverage })}
    {...(report.piProvenance === undefined ? {} : { piProvenance: report.piProvenance })}
  />
);
