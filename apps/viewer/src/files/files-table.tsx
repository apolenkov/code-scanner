// File table with verdicts, directories and optional Pi status.
import { piStatusLabel } from "../findings/finding/finding-labels.js";
import { displayPath } from "../model/display-path.js";
import type { ViewerFile } from "../model/model.js";
import { directoryOf } from "../model/model.js";
import { VerdictBadge } from "../report/severity-badge.js";

const BASE_FILE_COLUMNS = 4;
const PI_STATUS_COLUMN = 1;

const FilePathCell = ({
  file,
  selectedPath,
}: {
  readonly file: ViewerFile;
  readonly selectedPath: string | null;
}) => (
  <td className="break-all px-4 py-1.5 font-mono text-xs text-zinc-200 max-sm:order-1 max-sm:col-span-2 max-sm:min-w-0 max-sm:p-0">
    <button
      type="button"
      aria-pressed={selectedPath === file.path}
      className="w-full rounded text-left max-sm:min-h-6"
    >
      {displayPath(file.path)}
    </button>
  </td>
);

const PiStatusCell = ({ file }: { readonly file: ViewerFile }) => (
  <td className="px-4 py-1.5 max-sm:order-4 max-sm:col-span-2 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-2 max-sm:p-0">
    <span className="text-xs text-zinc-400 sm:hidden">Pi Status:</span>
    {file.piStatus === undefined ? (
      <span className="text-xs text-zinc-400">Not recorded</span>
    ) : (
      <VerdictBadge verdict={piStatusLabel(file.piStatus)} />
    )}
  </td>
);

interface FileRowProps {
  readonly file: ViewerFile;
  readonly onSelect: (file: ViewerFile) => void;
  readonly selectedPath: string | null;
  readonly showPiStatus: boolean;
}

const FileStatus = ({ file }: { readonly file: ViewerFile }) => (
  <>
    {" "}
    <VerdictBadge verdict={file.verdict} />
    {Object.entries(file.tools ?? {}).map(([tool, status]) => (
      <span key={tool} className="block text-xs text-zinc-300">
        {tool}: {status}
      </span>
    ))}
  </>
);

const FileRow = ({
  file,
  onSelect,
  selectedPath,
  showPiStatus,
}: FileRowProps): React.JSX.Element => (
  <tr
    onClick={(event) => {
      event.currentTarget.querySelector("button")?.focus();
      onSelect(file);
    }}
    className={`cursor-pointer border-b border-zinc-900 hover:bg-zinc-900 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-4 max-sm:py-3 ${
      selectedPath === file.path ? "bg-zinc-900" : ""
    }`}
  >
    <FilePathCell file={file} selectedPath={selectedPath} />
    <td className="px-4 py-1.5 font-mono text-xs text-zinc-300 max-sm:hidden">
      {displayPath(directoryOf(file.path))}
    </td>
    <td className="px-4 py-1.5 max-sm:order-2 max-sm:p-0">
      <FileStatus file={file} />
    </td>
    {showPiStatus && <PiStatusCell file={file} />}
    <td className="px-4 py-1.5 text-right font-mono text-xs text-zinc-300 max-sm:order-3 max-sm:p-0">
      <span className="font-sans text-zinc-400 sm:hidden">Findings: </span>
      {file.findingIds.length}
    </td>
  </tr>
);

const FileTableHead = ({ showPiStatus }: { readonly showPiStatus: boolean }) => (
  <thead className="max-sm:sr-only">
    <tr className="border-b border-zinc-800 text-left text-xs text-zinc-300">
      <th scope="col" className="px-4 py-2 font-medium">
        File
      </th>
      <th scope="col" className="px-4 py-2 font-medium max-sm:hidden">
        Directory
      </th>
      <th scope="col" className="px-4 py-2 font-medium">
        Verdict
      </th>
      {showPiStatus && (
        <th scope="col" className="px-4 py-2 font-medium">
          Pi Status
        </th>
      )}
      <th scope="col" className="px-4 py-2 text-right font-medium">
        Findings
      </th>
    </tr>
  </thead>
);

const EmptyRow = ({ columns }: { readonly columns: number }) => (
  <tr>
    <td colSpan={columns} className="px-4 py-8 text-center text-xs text-zinc-300">
      no files match the filter
    </td>
  </tr>
);

const FileTableBody = ({
  files,
  onSelect,
  selectedPath,
  showPiStatus,
  columns,
}: {
  readonly files: readonly ViewerFile[];
  readonly onSelect: (file: ViewerFile) => void;
  readonly selectedPath: string | null;
  readonly showPiStatus: boolean;
  readonly columns: number;
}) => (
  <tbody className="max-sm:block">
    {files.map((file) => (
      <FileRow
        key={file.path}
        file={file}
        onSelect={onSelect}
        selectedPath={selectedPath}
        showPiStatus={showPiStatus}
      />
    ))}
    {files.length === 0 && <EmptyRow columns={columns} />}
  </tbody>
);

/** File table: verdict, finding count, directory, and optional Pi status. */
export const FilesTable = ({
  files,
  onSelect,
  selectedPath,
}: {
  readonly files: readonly ViewerFile[];
  readonly onSelect: (file: ViewerFile) => void;
  readonly selectedPath: string | null;
}): React.JSX.Element => {
  const hasPiStatus = files.some((file) => file.piStatus !== undefined);
  const columns = BASE_FILE_COLUMNS + (hasPiStatus ? PI_STATUS_COLUMN : 0);
  return (
    <table className="w-full border-collapse text-sm max-sm:block">
      <caption className="sr-only">Files and verdicts</caption>
      <FileTableHead showPiStatus={hasPiStatus} />
      <FileTableBody
        files={files}
        onSelect={onSelect}
        selectedPath={selectedPath}
        showPiStatus={hasPiStatus}
        columns={columns}
      />
    </table>
  );
};
