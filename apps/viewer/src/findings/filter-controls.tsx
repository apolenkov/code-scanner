// Filter controls for the findings pane: select fields, sort, group and search.

import { displayPath } from "../model/display-path.js";
import type { FindingFilter, FindingSortBy, GroupBy, ReportData } from "../model/model.js";
import { distinct } from "../model/model.js";
import type { SelectSpec } from "./filters.js";
import { FilterBar, FilterSelect, FindingSortSelect, selectField } from "./filters.js";
import { findingKindLabel, streamTag } from "./finding/finding-labels.js";
import { GroupBySelect } from "./group-by.js";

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
    onChange: (kind) => {
      input.onFilter({ ...input.filter, kind });
    },
    formatOption: findingKindLabel,
  });

const sourceSpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Source",
    value: input.filter.detector,
    options: distinct(input.report.findings.flatMap((finding) => finding.detectors)),
    onChange: (detector) => {
      input.onFilter({ ...input.filter, detector });
    },
    formatOption: streamTag,
  });

const severitySpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Severity",
    value: input.filter.severity,
    options: distinct(input.report.findings.map((finding) => finding.severity)),
    onChange: (severity) => {
      input.onFilter({ ...input.filter, severity });
    },
  });

const directorySpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Directory",
    value: input.filter.directory,
    options: input.directories,
    formatOption: (key) => (displayPath(key) === key ? key : `${displayPath(key)} (invalid UTF-8)`),
    onChange: (directory) => {
      input.onFilter({ ...input.filter, directory });
    },
  });

const verdictSpec = (input: FilterSpecInput): SelectSpec =>
  selectField({
    label: "Verdict",
    value: input.filter.verdict,
    options: distinct(input.report.files.map((file) => file.verdict)),
    onChange: (verdict) => {
      input.onFilter({ ...input.filter, verdict });
    },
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
}): React.JSX.Element => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    Search
    <input
      type="search"
      value={filter.q ?? ""}
      onChange={(event) => {
        onFilter({
          ...filter,
          q: event.target.value === "" ? null : event.target.value,
        });
      }}
      className="min-h-8 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
    />
  </label>
);

export interface FindingsFilterBarInput {
  readonly report: Report;
  readonly filter: FindingFilter;
  readonly onFilter: (next: FindingFilter) => void;
  readonly sortBy: FindingSortBy;
  readonly onSortBy: (sortBy: FindingSortBy) => void;
  readonly groupBy: GroupBy;
  readonly onGroupBy: (groupBy: GroupBy) => void;
  readonly directories: readonly string[];
}

export const FindingsFilterBar = ({
  report,
  filter,
  onFilter,
  sortBy,
  onSortBy,
  groupBy,
  onGroupBy,
  directories,
}: FindingsFilterBarInput): React.JSX.Element => (
  <FilterBar>
    {findingFilterSpecs({ report, filter, onFilter, directories }).map((spec) => (
      <FilterSelect key={spec.label} spec={spec} />
    ))}
    <FindingSortSelect value={sortBy} onChange={onSortBy} />
    <SearchInput filter={filter} onFilter={onFilter} />
    <GroupBySelect value={groupBy} onChange={onGroupBy} />
  </FilterBar>
);
