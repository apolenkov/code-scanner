// Catalog toolbar — the group-by button row and the filter bar of the
// findings catalog. Filter selects are data-driven SelectSpec rows like
// the viewer panes; the search box writes straight to the URL state.

import type { FileVerdict, Finding } from "@codescan/core";
import type { GroupBy } from "@codescan/viewer";
import {
  distinct,
  FilterBar,
  FilterSelect,
  findingKindLabel,
  FindingSortSelect,
  selectField,
  streamTag,
} from "@codescan/viewer";
import type { RefObject } from "react";

import { CATALOG_ROW_CAP } from "../../api/api-context/dashboard-api.js";
import { GROUP_KEYS } from "../../hooks/poll-delay/use-catalog-keys.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import { formatCount } from "../../model/file-adapter/format.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";

const GROUP_OPTIONS: readonly { value: GroupBy; label: string }[] = [
  { value: "none", label: "None" },
  { value: "file", label: "File" },
  { value: "kind", label: "Kind" },
  { value: "detector", label: "Source" },
  { value: "severity", label: "Severity" },
  { value: "directory", label: "Directory" },
];

const GROUP_BUTTON = "rounded-[2px] px-2 py-1 text-xs font-mono";

const FILTER_INPUT = "rounded border border-control bg-surface px-2 py-1 text-xs text-ink";

export const GroupByRow = ({
  group,
  setUrl,
}: {
  readonly group: GroupBy;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}): React.JSX.Element => (
  <div className="flex flex-wrap items-center gap-4 border-b border-rule py-2">
    <span className="text-xs text-ink-2">Group By</span>
    <div role="group" aria-label="grouping" className="flex max-w-full flex-wrap gap-1">
      {GROUP_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={group === option.value}
          onClick={() => {
            setUrl({ group: option.value }, "push");
          }}
          className={`${GROUP_BUTTON} ${
            group === option.value
              ? "border-b-2 border-accent bg-surface text-ink"
              : "border-b-2 border-transparent text-ink-2 hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  </div>
);

interface CatalogShortcutHelpProps {
  readonly enabled: boolean;
  readonly setEnabled: (enabled: boolean) => void;
}

const ShortcutList = () => (
  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
    <li>
      <kbd>/</kbd> Search
    </li>
    {Object.entries(GROUP_KEYS).map(([key, value]) => (
      <li key={key}>
        <kbd>g {key}</kbd> {GROUP_OPTIONS.find((option) => option.value === value)?.label}
      </li>
    ))}
    <li>
      <kbd>Escape</kbd> Close File Drawer or Leave Input
    </li>
  </ul>
);

export const CatalogShortcutHelp = ({
  enabled,
  setEnabled,
}: CatalogShortcutHelpProps): React.JSX.Element => (
  <details className="border-b border-rule py-2 text-xs text-ink-2">
    <summary className="cursor-pointer">Keyboard Shortcuts</summary>
    <label className="mt-2 flex min-h-6 items-center gap-2">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => {
          setEnabled(event.target.checked);
        }}
      />
      Enable Character Shortcuts
    </label>
    <ShortcutList />
  </details>
);

interface FilterSpecInput {
  readonly findings: readonly Finding[];
  readonly files: readonly FileVerdict[];
  readonly url: UrlState;
  readonly patchFilter: (patch: Partial<UrlState>) => void;
}

const findingSpecs = ({ findings, url, patchFilter }: FilterSpecInput) => [
  selectField({
    label: "Kind",
    value: url.kind,
    options: distinct(findings.map((f) => f.kind)),
    onChange: (kind) => {
      patchFilter({ kind });
    },
    formatOption: findingKindLabel,
  }),
  selectField({
    label: "Source",
    value: url.detector,
    options: distinct(findings.flatMap((f) => [...f.detectors])),
    onChange: (detector) => {
      patchFilter({ detector });
    },
    formatOption: streamTag,
  }),
  selectField({
    label: "Severity",
    value: url.severity,
    options: distinct(findings.map((f) => f.severity)),
    onChange: (severity) => {
      patchFilter({ severity });
    },
  }),
];

const verdictSpec = ({ files, url, patchFilter }: FilterSpecInput) =>
  selectField({
    label: "Verdict",
    value: url.verdict,
    options: distinct(files.map((f) => f.verdict)),
    onChange: (verdict) => {
      patchFilter({ verdict });
    },
  });

const catalogFilterSpecs = (input: FilterSpecInput) => [...findingSpecs(input), verdictSpec(input)];

const SearchInput = ({
  url,
  setUrl,
  searchRef,
}: {
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly searchRef: RefObject<HTMLInputElement | null>;
}) => (
  <label className="flex items-center gap-2 text-xs text-ink-2">
    Search Findings
    <input
      ref={searchRef}
      type="search"
      className={FILTER_INPUT}
      value={url.q ?? ""}
      onChange={(event) => {
        setUrl({ q: event.target.value === "" ? null : event.target.value }, "replace");
      }}
    />
  </label>
);

interface CatalogFilterBarProps {
  readonly findings: readonly Finding[];
  readonly files: readonly FileVerdict[];
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly truncated: boolean;
  readonly searchRef: RefObject<HTMLInputElement | null>;
}

const TruncatedNote = () => (
  <span className="text-xs text-ink-2">
    catalog truncated at {formatCount(CATALOG_ROW_CAP)} rows — refine the filters
  </span>
);

export const CatalogFilterBar = ({
  findings,
  files,
  url,
  setUrl,
  truncated,
  searchRef,
}: CatalogFilterBarProps): React.JSX.Element => (
  <FilterBar>
    {catalogFilterSpecs({
      findings,
      files,
      url,
      patchFilter: (patch) => {
        setUrl(patch, "push");
      },
    }).map((spec) => (
      <FilterSelect key={spec.label} spec={spec} />
    ))}
    <FindingSortSelect
      value={url.sort}
      onChange={(sort) => {
        setUrl({ sort }, "push");
      }}
    />
    <SearchInput url={url} setUrl={setUrl} searchRef={searchRef} />
    {truncated && <TruncatedNote />}
  </FilterBar>
);
