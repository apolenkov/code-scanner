// Findings pane for the portable report. File browsing lives in files-pane.tsx.

import { useState } from "react";

import { ReportCatalogSummary } from "./catalog-summary.js";
import type { SelectSpec } from "./filters.js";
import { FilterBar, FilterSelect, FindingSortSelect, selectField } from "./filters.js";
import { excerptModeOf } from "./finding-details.js";
import { findingCountLabel, findingKindLabel, streamTag } from "./finding-labels.js";
import { FindingsTable } from "./findings-table.js";
import { GROUP_VALUES, GroupBySelect } from "./group-by.js";
import { readHash, useHashState } from "./hash-state.js";
import type { FindingFilter, FindingSortBy, GroupBy, ReportData } from "./model.js";
import {
  ALL_FINDINGS,
  countShownFindings,
  directoryOf,
  distinct,
  fileDirectories,
  filterFindings,
  groupFiles,
  groupFindings,
} from "./model.js";

type Report = ReportData;

interface FilterSpecInput {
  readonly report: Report;
  readonly filter: FindingFilter;
  readonly onFilter: (next: FindingFilter) => void;
  readonly directories: readonly string[];
}

const kindSpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Kind",
    value: input.filter.kind,
    options: distinct(input.report.findings.map((finding) => finding.kind)),
    onChange: (kind) => input.onFilter({ ...input.filter, kind }),
    formatOption: findingKindLabel,
  });

const sourceSpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Source",
    value: input.filter.detector,
    options: distinct(input.report.findings.flatMap((finding) => finding.detectors)),
    onChange: (detector) => input.onFilter({ ...input.filter, detector }),
    formatOption: streamTag,
  });

const severitySpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Severity",
    value: input.filter.severity,
    options: distinct(input.report.findings.map((finding) => finding.severity)),
    onChange: (severity) => input.onFilter({ ...input.filter, severity }),
  });

const directorySpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Directory",
    value: input.filter.directory,
    options: input.directories,
    onChange: (directory) => input.onFilter({ ...input.filter, directory }),
  });

const verdictSpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Verdict",
    value: input.filter.verdict,
    options: distinct(input.report.files.map((file) => file.verdict)),
    onChange: (verdict) => input.onFilter({ ...input.filter, verdict }),
  });

const findingFilterSpecs = (input: FilterSpecInput): readonly SelectSpec[] => [
  kindSpec(input),
  sourceSpec(input),
  severitySpec(input),
  directorySpec(input),
  verdictSpec(input),
];

const SearchInput = ({
  filter,
  onFilter,
}: {
  readonly filter: FindingFilter;
  readonly onFilter: (next: FindingFilter) => void;
}) => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    Search
    <input
      type="search"
      value={filter.q ?? ""}
      onChange={(event) =>
        onFilter({
          ...filter,
          q: event.target.value === "" ? null : event.target.value,
        })
      }
      className="min-h-8 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
    />
  </label>
);

const FindingsFilterBar = ({
  report,
  filter,
  onFilter,
  sortBy,
  onSortBy,
  groupBy,
  onGroupBy,
  directories,
}: {
  readonly report: Report;
  readonly filter: FindingFilter;
  readonly onFilter: (next: FindingFilter) => void;
  readonly sortBy: FindingSortBy;
  readonly onSortBy: (sortBy: FindingSortBy) => void;
  readonly groupBy: GroupBy;
  readonly onGroupBy: (groupBy: GroupBy) => void;
  readonly directories: readonly string[];
}) => (
  <FilterBar>
    {findingFilterSpecs({ report, filter, onFilter, directories }).map((spec) => (
      <FilterSelect key={spec.label} spec={spec} />
    ))}
    <FindingSortSelect value={sortBy} onChange={onSortBy} />
    <SearchInput filter={filter} onFilter={onFilter} />
    <GroupBySelect value={groupBy} onChange={onGroupBy} />
  </FilterBar>
);

interface GroupsOfOptions {
  readonly report: Report;
  readonly filter: FindingFilter;
  readonly groupBy: GroupBy;
  readonly sortBy: FindingSortBy;
}

const groupsOf = ({ report, filter, groupBy, sortBy }: GroupsOfOptions) =>
  groupBy === "file"
    ? groupFiles(report.files, report.findings, { filter, sortBy })
    : groupFindings(
        filterFindings(report.findings, filter, { files: report.files, sortBy }),
        groupBy,
        sortBy,
      );

const directoriesOf = (report: Report, groupBy: GroupBy): readonly string[] =>
  groupBy === "file"
    ? fileDirectories(report.files)
    : distinct(report.findings.flatMap((finding) => finding.paths.map(directoryOf)));

const FILTER_KEYS = ["kind", "detector", "severity", "directory", "verdict", "q"] as const;

const SORT_VALUES: readonly FindingSortBy[] = ["severity", "file", "source"];

/** Remove control characters while retaining complete values accepted by
 * the controls, including long directory names and custom stream IDs. */
const filterValue = (value: string | undefined): string =>
  (value ?? "").replaceAll(/[\u0000-\u001F\u007F]/gu, "");

const initialFilter = (): FindingFilter => {
  const hash = readHash();
  return {
    ...ALL_FINDINGS,
    ...Object.fromEntries(
      FILTER_KEYS.map((key): [string, string] => [key, filterValue(hash[key])]).filter(
        ([, value]) => value !== "",
      ),
    ),
  };
};

const initialChoice = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
  allowed.find((value) => value === readHash()[key]) ?? fallback;

const useFindingsView = () => {
  const [filter, setFilter] = useState<FindingFilter>(initialFilter);
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    initialChoice("group", GROUP_VALUES, "kind"),
  );
  const [sortBy, setSortBy] = useState<FindingSortBy>(() =>
    initialChoice("sort", SORT_VALUES, "severity"),
  );
  useHashState({
    ...Object.fromEntries(FILTER_KEYS.map((key) => [key, filter[key] ?? ""])),
    group: groupBy === "kind" ? "" : groupBy,
    sort: sortBy === "severity" ? "" : sortBy,
  });
  return { filter, setFilter, groupBy, setGroupBy, sortBy, setSortBy };
};

interface FindingsViewModel {
  readonly filter: FindingFilter;
  readonly setFilter: (next: FindingFilter) => void;
  readonly groupBy: GroupBy;
  readonly setGroupBy: (groupBy: GroupBy) => void;
  readonly sortBy: FindingSortBy;
  readonly setSortBy: (sortBy: FindingSortBy) => void;
  readonly groups: ReturnType<typeof groupsOf>;
  readonly directories: readonly string[];
  readonly filtered: boolean;
  readonly shown: number;
}

const useFindingsViewModel = (report: Report): FindingsViewModel => {
  const { filter, setFilter, groupBy, setGroupBy, sortBy, setSortBy } = useFindingsView();
  const groups = groupsOf({ report, filter, groupBy, sortBy });
  const directories = directoriesOf(report, groupBy);
  const filtered = FILTER_KEYS.some((key) => filter[key] !== null);
  const shown = countShownFindings(groups);
  return {
    filter,
    setFilter,
    groupBy,
    setGroupBy,
    sortBy,
    setSortBy,
    groups,
    directories,
    filtered,
    shown,
  };
};

const FindingsControls = ({
  report,
  view,
}: {
  readonly report: Report;
  readonly view: FindingsViewModel;
}): React.JSX.Element => (
  <>
    <FindingsFilterBar
      report={report}
      filter={view.filter}
      onFilter={view.setFilter}
      sortBy={view.sortBy}
      onSortBy={view.setSortBy}
      groupBy={view.groupBy}
      onGroupBy={view.setGroupBy}
      directories={view.directories}
    />
    <p role="status" className="px-4 py-1 text-xs text-zinc-400">
      {view.shown} of {findingCountLabel(report.findings.length)} shown
    </p>
  </>
);

export const FindingsPane = ({ report }: { readonly report: Report }): React.JSX.Element => {
  const view = useFindingsViewModel(report);
  return (
    <section aria-labelledby="findings-heading">
      <h2 id="findings-heading" className="sr-only">
        Findings
      </h2>
      <FindingsControls report={report} view={view} />
      <ReportCatalogSummary report={report} />
      <FindingsTable
        groups={view.groups}
        grouped={view.groupBy !== "none"}
        groupBy={view.groupBy}
        excerptMode={excerptModeOf(report.summary)}
        {...(view.filtered ? { onClearFilters: () => view.setFilter(ALL_FINDINGS) } : {})}
      />
    </section>
  );
};
