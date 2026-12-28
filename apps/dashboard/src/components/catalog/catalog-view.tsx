// Findings catalog view: URL-driven filters + grouping over the shared
// viewer model, FindingsTable for rows; the inspector owns the open file.
// Toolbar controls live in catalog-controls.tsx; file-group headers and
// table keyboard navigation live in file-group-header.tsx.

import type {
  CoverageByStream,
  ExcerptMode,
  FindingGroup,
  PiCoverageSummary,
  PiProvenanceSummary,
  ViewerFile,
  ViewerFinding,
} from "@codescan/viewer";
import {
  CatalogSummary,
  countShownFindings,
  filterFindings,
  findingCountLabel,
  FindingsTable,
  groupFiles,
  groupFindings,
} from "@codescan/viewer";
import { useMemo, useRef } from "react";

import { useCatalogKeys } from "../../hooks/catalog/use-catalog-keys.js";
import { useInspectorFocus } from "../../hooks/catalog/use-inspector-focus.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { UrlState } from "../../model/url-state.js";
import { CatalogFilterBar, CatalogShortcutHelp, GroupByRow } from "./catalog-controls.js";
import { FileGroupHeader } from "./file-group-header.js";

interface CatalogViewProps {
  readonly findings: readonly ViewerFinding[];
  readonly files: readonly ViewerFile[];
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly truncated?: boolean;
  readonly coverage?: CoverageByStream;
  readonly selectedStreams?: readonly string[];
  readonly excerptMode?: ExcerptMode;
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiProvenanceSummary | null;
}

interface CatalogData {
  readonly groups: readonly FindingGroup[];
}

/** Filtered/grouped catalog + the drawer target, derived from the URL. */
const catalogData = (
  findings: readonly ViewerFinding[],
  files: readonly ViewerFile[],
  url: UrlState,
): CatalogData => {
  const filter = {
    kind: url.kind,
    detector: url.detector,
    severity: url.severity,
    verdict: url.verdict,
    directory: null,
    q: url.q,
  } as const;
  const groups =
    url.group === "file"
      ? groupFiles(files, findings, { filter, sortBy: url.sort })
      : groupFindings(
          filterFindings(findings, filter, { files, sortBy: url.sort }),
          url.group,
          url.sort,
        );
  return { groups };
};

interface CatalogTableProps {
  readonly groups: readonly FindingGroup[];
  readonly url: UrlState;
  readonly excerptMode: ExcerptMode;
  readonly setUrl: CatalogViewProps["setUrl"];
}

const CLEARED_FILTERS = {
  kind: null,
  detector: null,
  severity: null,
  verdict: null,
  q: null,
} as const;

const isFiltered = (url: UrlState): boolean =>
  (Object.keys(CLEARED_FILTERS) as (keyof typeof CLEARED_FILTERS)[]).some(
    (key) => url[key] !== null,
  );

const inspectorOpener =
  (setUrl: CatalogTableProps["setUrl"], focus: ReturnType<typeof useInspectorFocus>) =>
  (finding: ViewerFinding, selectedPath: string | undefined, opener: HTMLButtonElement): void => {
    const path = selectedPath ?? finding.paths[0];
    if (path !== undefined) {
      focus?.begin({ path, findingId: finding.id, opener });
      setUrl({ file: path }, "push");
    }
  };

const fileGroupHeader =
  (
    openPath: string | null,
    setUrl: CatalogTableProps["setUrl"],
    focus: ReturnType<typeof useInspectorFocus>,
  ) =>
  (group: FindingGroup) => (
    <FileGroupHeader
      group={group}
      openPath={openPath}
      setUrl={(patch, mode) => {
        focus?.cancel();
        setUrl(patch, mode);
      }}
    />
  );

const CatalogTable = ({ groups, url, excerptMode, setUrl }: CatalogTableProps) => {
  const focus = useInspectorFocus();
  return (
    <FindingsTable
      groups={groups}
      {...(isFiltered(url)
        ? {
            onClearFilters: () => {
              setUrl(CLEARED_FILTERS, "replace");
            },
          }
        : {})}
      grouped={url.group !== "none"}
      groupBy={url.group}
      excerptMode={excerptMode}
      {...(url.group === "file"
        ? {
            renderGroupHeader: fileGroupHeader(url.file, setUrl, focus),
          }
        : {})}
      showId={false}
      onOpenInspector={inspectorOpener(setUrl, focus)}
    />
  );
};

interface CatalogSectionProps extends CatalogViewProps {
  readonly searchRef: React.RefObject<HTMLInputElement | null>;
  readonly groups: readonly FindingGroup[];
}

const ShownStatus = ({
  groups,
  total,
}: {
  readonly groups: readonly FindingGroup[];
  readonly total: number;
}) => (
  // Plain text: the scan live region is the single role=status announcer.
  <p className="py-1 text-xs text-ink-2">
    {countShownFindings(groups)} of {findingCountLabel(total)} shown
  </p>
);

const CatalogEvidenceSummary = ({
  groups,
  files,
  findings,
  coverage,
  selectedStreams,
  piCoverage,
  piProvenance,
}: { readonly groups: readonly FindingGroup[] } & Pick<
  CatalogViewProps,
  "files" | "findings" | "coverage" | "selectedStreams" | "piCoverage" | "piProvenance"
>) => (
  <>
    <ShownStatus groups={groups} total={findings.length} />
    <CatalogSummary
      files={files}
      findings={findings}
      {...(selectedStreams === undefined ? {} : { selectedStreams })}
      {...(coverage === undefined ? {} : { coverage })}
      {...(piCoverage === undefined ? {} : { piCoverage })}
      {...(piProvenance === undefined ? {} : { piProvenance })}
    />
  </>
);

const CatalogSection = ({ searchRef, groups, ...props }: CatalogSectionProps) => {
  const { findings, files, url, setUrl } = props;
  const excerptMode = props.excerptMode ?? "masked";
  return (
    <section aria-label="findings catalog">
      <GroupByRow group={url.group} setUrl={setUrl} />
      <CatalogFilterBar
        findings={findings}
        files={files}
        url={url}
        setUrl={setUrl}
        truncated={props.truncated ?? false}
        searchRef={searchRef}
      />
      <CatalogEvidenceSummary {...props} groups={groups} />
      <CatalogTable groups={groups} url={url} excerptMode={excerptMode} setUrl={setUrl} />
    </section>
  );
};

export const CatalogView = (props: CatalogViewProps): React.JSX.Element => {
  const { findings, files, url, setUrl } = props;
  const searchRef = useRef<HTMLInputElement>(null);
  const shortcuts = useCatalogKeys({
    drawerOpen: url.file !== null,
    setUrl,
    searchRef,
  });
  // Grouping is the catalog's heavy path (up to the 20k-row cap); recompute
  // only when the inputs actually change.
  const { groups } = useMemo(() => catalogData(findings, files, url), [findings, files, url]);
  return (
    <>
      <CatalogShortcutHelp {...shortcuts} />
      <CatalogSection {...props} searchRef={searchRef} groups={groups} />
    </>
  );
};
