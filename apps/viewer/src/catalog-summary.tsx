import { EngineCoverage, selectedEngines } from "./engine-coverage.js";
import { PiPinStatus } from "./pin-status.js";
import type {
  CoverageByStream,
  PiCoverageSummary,
  PiGateSummary,
  PiProvenanceSummary,
  ReportData,
  ViewerFile,
  ViewerFinding,
} from "./report-data.js";

const checkedVerdict = (file: ViewerFile): boolean =>
  file.verdict === "flagged" || file.verdict === "clean";

const incompleteFile = (file: ViewerFile): boolean =>
  file.verdict === "error" || file.verdict === "skipped";

const incompleteStreamChecks = (coverage: CoverageByStream): number =>
  Object.values(coverage).reduce(
    (total, stream) => total + stream.skipped + stream.errors,
    0,
  );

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

const PiProvenanceLine = ({
  provenance,
}: {
  readonly provenance: PiProvenanceSummary;
}) => (
  <p aria-label="Pi model provenance" className="mt-2 text-xs text-zinc-400">
    Pi model: <code>{provenance.modelId}</code> · revision{" "}
    <code>{provenance.modelRevision}</code> · contract{" "}
    <code>{provenance.contractVersion}</code>
  </p>
);

const formatTriageThreshold = (value: unknown): string =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1
    ? value.toFixed(2)
    : "unknown";

const formatGateThreshold = (value: number): string => value.toFixed(2);

/** The resolved gate state sits right under the Pi counters: an enabled
 * gate explains the "Not selected" tally; a disabled one states why. A scan
 * that did not select Pi has no use for the gate, so it shows no gate line
 * unless the gate was on. */
const PiGateLine = ({ gate }: { readonly gate: PiGateSummary }) => (
  <p
    aria-label="Pi gate status"
    className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400"
  >
    <span className="font-medium text-zinc-300">
      Gate: {gate.status.enabled ? "on" : "off"}
    </span>
    {!gate.status.enabled && <span>Reason: {gate.status.reason}</span>}
    {gate.status.model !== undefined && (
      <span>
        Model: <code>{gate.status.model}</code>
      </span>
    )}
    {gate.status.revision !== undefined && (
      <span>
        Revision: <code>{gate.status.revision}</code>
      </span>
    )}
    {gate.status.threshold !== undefined && (
      <span>Threshold: {formatGateThreshold(gate.status.threshold)}</span>
    )}
    {gate.usage !== undefined && (
      <span>
        Gate calls: {gate.usage.calls} · in {gate.usage.input} · out{" "}
        {gate.usage.output}
      </span>
    )}
  </p>
);

const PiEvidenceSummary = ({
  coverage,
  provenance,
  gate,
}: {
  readonly coverage?: PiCoverageSummary;
  readonly provenance?: PiProvenanceSummary | null;
  readonly gate?: PiGateSummary;
}) => (
  <>
    {coverage !== undefined && piWasUsed(coverage) && (
      <div
        aria-label={`Pi mode: ${coverage.mode}`}
        className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-300"
      >
        <span className="font-medium text-zinc-200">
          Pi mode: {coverage.mode}
        </span>
        <span>Eligible: {coverage.eligible}</span>
        <span>Selected: {coverage.selected}</span>
        <span>Checked: {coverage.checked}</span>
        <span>Not selected: {coverage.notSelected}</span>
        <span>Errors: {coverage.errors}</span>
        <span>Technical skips: {coverage.technicalSkipped}</span>
        <span>Pi calls: {coverage.calls}</span>
        {coverage.mode === "triage" && (
          <span>
            Triage threshold: {formatTriageThreshold(coverage.threshold)}
          </span>
        )}
      </div>
    )}
    {provenance != null && <PiProvenanceLine provenance={provenance} />}
    <PiPinStatus provenance={provenance} />
    {gate !== undefined && <PiGateLine gate={gate} />}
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

const gateApplies = (
  gate: PiGateSummary | undefined,
  coverage: CoverageByStream | undefined,
  selectedStreams: readonly string[] | undefined,
): gate is PiGateSummary =>
  gate !== undefined &&
  (gate.status.enabled ||
    selectedEngines(coverage, selectedStreams).has("pi") ||
    coverage?.pi !== undefined);

const SummaryEvidence = ({
  files,
  coverage,
  selectedStreams,
  piCoverage,
  piProvenance,
  piGate,
}: {
  readonly files: readonly ViewerFile[];
  readonly coverage?: CoverageByStream;
  readonly selectedStreams?: readonly string[];
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
  readonly piGate?: PiGateSummary;
}) => (
  <>
    <EngineCoverage
      coverage={coverage}
      files={files}
      selected={selectedStreams}
    />
    <PiEvidenceSummary
      {...(piCoverage === undefined ? {} : { coverage: piCoverage })}
      {...(piProvenance === undefined ? {} : { provenance: piProvenance })}
      {...(gateApplies(piGate, coverage, selectedStreams)
        ? { gate: piGate }
        : {})}
    />
  </>
);

export const CatalogSummary = ({
  files,
  findings,
  coverage,
  piCoverage,
  piProvenance,
  piGate,
  selectedStreams,
}: {
  readonly selectedStreams?: readonly string[];
  readonly files: readonly ViewerFile[];
  readonly findings: readonly ViewerFinding[];
  readonly coverage?: CoverageByStream;
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
  readonly piGate?: PiGateSummary;
}) => {
  const filesProcessed = files.filter(checkedVerdict).length;
  const incompleteChecks = incompleteCount(files, coverage);

  return (
    <section
      aria-label="catalog summary"
      className="border-b border-zinc-800 px-4 py-2"
    >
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
        {...(piGate === undefined ? {} : { piGate })}
      />
    </section>
  );
};

/** CatalogSummary fed from a whole report (both panes use it). */
export const ReportCatalogSummary = ({
  report,
}: {
  readonly report: ReportData;
}) => (
  <CatalogSummary
    files={report.files}
    findings={report.findings}
    {...(report.summary?.coverage === undefined
      ? {}
      : { coverage: report.summary.coverage })}
    {...(report.piCoverage === undefined
      ? {}
      : { piCoverage: report.piCoverage })}
    {...(report.piProvenance === undefined
      ? {}
      : { piProvenance: report.piProvenance })}
    {...(report.summary?.piGate === undefined
      ? {}
      : { piGate: report.summary.piGate })}
  />
);
