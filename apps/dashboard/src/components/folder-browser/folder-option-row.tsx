import type { FsEntry } from "../../api/types.js";

/** One subfolder row: a focusable listbox option with a git marker. */

interface RowProps {
  readonly entry: FsEntry;
  readonly selected: boolean;
  readonly tabStop: boolean;
  readonly focusRef: (element: HTMLLIElement | null) => void;
  readonly onSelect: () => void;
  readonly onKey: (event: React.KeyboardEvent<HTMLLIElement>) => void;
  readonly onHover: () => void;
}

export const OptionRow = ({
  entry,
  selected,
  tabStop,
  focusRef,
  onSelect,
  onKey,
  onHover,
}: RowProps): React.JSX.Element => (
  <li
    ref={focusRef}
    role="option"
    aria-selected={selected}
    tabIndex={tabStop ? 0 : -1}
    onClick={onSelect}
    onKeyDown={onKey}
    onMouseEnter={onHover}
    className={`flex cursor-pointer items-center gap-2 px-2 py-1 text-xs ${
      selected ? "bg-surface text-ink" : "text-ink-2"
    }`}
  >
    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
    {entry.isGit && (
      <span aria-hidden="true" title="git repository">
        ⎇
      </span>
    )}
  </li>
);
