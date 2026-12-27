// File pane for the portable report. Findings browsing lives in panes.tsx.

import { useState } from "react";

import type { SelectSpec } from "../findings/filters.js";
import { FilterBar, FilterSelect, selectField } from "../findings/filters.js";
import { excerptModeOf } from "../findings/finding/finding-details.js";
import { directoryOptionLabel } from "../model/display-path.js";
import type { FileFilter, ReportData, ViewerFile } from "../model/model.js";
import { distinct, fileDirectories, filterFiles, findingsForFile } from "../model/model.js";
import { ReportCatalogSummary } from "../report/catalog-summary.js";
import { readHash, useHashState } from "../report/hash-state.js";
import { FileDrawer } from "./file-drawer.js";
import { FilesTable } from "./files-table.js";

const fileFilterSpecs = (
  report: ReportData,
  filter: FileFilter,
  onFilter: (next: FileFilter) => void,
): readonly SelectSpec[] => [
  selectField({
    label: "Verdict",
    value: filter.verdict,
    options: distinct(report.files.map((file) => file.verdict)),
    onChange: (verdict) => {
      onFilter({ ...filter, verdict });
    },
  }),
  selectField({
    label: "Directory",
    value: filter.directory,
    options: fileDirectories(report.files),
    formatOption: directoryOptionLabel,
    onChange: (directory) => {
      onFilter({ ...filter, directory });
    },
  }),
];

const FlaggedOnly = ({
  filter,
  onFilter,
}: {
  readonly filter: FileFilter;
  readonly onFilter: (next: FileFilter) => void;
}) => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    <input
      type="checkbox"
      checked={filter.flagged === true}
      onChange={(event) => {
        onFilter({ ...filter, flagged: event.target.checked ? true : null });
      }}
    />
    Flagged Only
  </label>
);

const FileFilterBar = ({
  report,
  filter,
  onFilter,
}: {
  readonly report: ReportData;
  readonly filter: FileFilter;
  readonly onFilter: (next: FileFilter) => void;
}) => (
  <FilterBar>
    {fileFilterSpecs(report, filter, onFilter).map((spec) => (
      <FilterSelect key={spec.label} spec={spec} />
    ))}
    <FlaggedOnly filter={filter} onFilter={onFilter} />
  </FilterBar>
);

const SelectedFileDrawer = ({
  report,
  file,
  onClose,
}: {
  readonly report: ReportData;
  readonly file: ViewerFile | null;
  readonly onClose: () => void;
}) =>
  file === null ? null : (
    <FileDrawer
      file={file}
      findings={findingsForFile(report.findings, file)}
      excerptMode={excerptModeOf(report.summary)}
      onClose={onClose}
    />
  );

const initialFileFilter = (report: ReportData): FileFilter => {
  const hash = readHash();
  return {
    directory:
      fileDirectories(report.files).find((directory) => directory === hash.fileDirectory) ?? null,
    verdict:
      distinct(report.files.map((file) => file.verdict)).find(
        (verdict) => verdict === hash.fileVerdict,
      ) ?? null,
    flagged: hash.fileFlagged === "true" ? true : null,
  };
};

export const FilesPane = ({ report }: { readonly report: ReportData }): React.JSX.Element => {
  const [filter, setFilter] = useState<FileFilter>(() => initialFileFilter(report));
  useHashState({
    fileDirectory: filter.directory ?? "",
    fileVerdict: filter.verdict ?? "",
    fileFlagged: filter.flagged === true ? "true" : "",
  });
  const [selected, setSelected] = useState<ViewerFile | null>(null);
  const files = filterFiles(report.files, filter);
  const onSelect = (file: ViewerFile): void => {
    setSelected((previous) => (previous?.path === file.path ? null : file));
  };

  return (
    <section>
      <FileFilterBar report={report} filter={filter} onFilter={setFilter} />
      <ReportCatalogSummary report={report} />
      <FilesTable files={files} selectedPath={selected?.path ?? null} onSelect={onSelect} />
      <SelectedFileDrawer
        report={report}
        file={selected}
        onClose={() => {
          setSelected(null);
        }}
      />
    </section>
  );
};
