// File-group header + keyboard navigation for the grouped catalog: the
// file path is a real button (selects the file in the inspector via ?file=), ArrowUp/Down
// move focus across file buttons and Enter selects the focused one.

import type { FindingGroup } from "@codescan/viewer";
import { piStatusLabel, VerdictBadge } from "@codescan/viewer";
import type { KeyboardEvent } from "react";

import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import { pluralize } from "../../model/file-adapter/format.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";

const FILE_BUTTON_SELECTOR = "[data-file-button]";

const moveFileFocus = (target: HTMLElement, delta: number): void => {
  const table = target.closest("table");
  if (table === null) {
    return;
  }
  const buttons = [...table.querySelectorAll<HTMLElement>(FILE_BUTTON_SELECTOR)];
  const next = buttons[buttons.indexOf(target) + delta];
  next?.focus();
};

const moveKeyFocus = (event: KeyboardEvent<HTMLButtonElement>, target: HTMLElement): boolean => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return false;
  }
  event.preventDefault();
  moveFileFocus(target, event.key === "ArrowDown" ? 1 : -1);
  return true;
};

const enterKeyOpen = (
  event: KeyboardEvent<HTMLButtonElement>,
  target: HTMLElement,
  setUrl: (patch: Partial<UrlState>, mode: NavMode) => void,
): void => {
  if (event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  const path = target.dataset.path;
  if (path !== undefined) {
    setUrl({ file: path }, "push");
  }
};

/** Table-scoped key handling: arrows move between file buttons, Enter
 * opens the focused file in the drawer. */
const fileTableKeyDown =
  (setUrl: (patch: Partial<UrlState>, mode: NavMode) => void) =>
  (event: KeyboardEvent<HTMLButtonElement>): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.hasAttribute("data-file-button")) {
      return;
    }
    if (!moveKeyFocus(event, target)) {
      enterKeyOpen(event, target, setUrl);
    }
  };

interface FileGroupButtonProps {
  readonly path: string;
  readonly pressed: boolean;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const FileGroupButton = ({ path, pressed, setUrl }: FileGroupButtonProps) => (
  <button
    type="button"
    aria-pressed={pressed}
    data-file-button
    data-path={path}
    onClick={(event) => {
      event.currentTarget.focus();
      setUrl({ file: path }, "push");
    }}
    onKeyDown={fileTableKeyDown(setUrl)}
    className="min-w-0 break-all rounded-[2px] text-left font-mono text-xs text-ink hover:text-accent max-sm:w-full"
  >
    {path}
  </button>
);

interface FileGroupHeaderProps {
  readonly group: FindingGroup;
  readonly openPath: string | null;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

/** Header of a file group: path button, verdict badge, live count. */
export const FileGroupHeader = ({
  group,
  openPath,
  setUrl,
}: FileGroupHeaderProps): React.JSX.Element => {
  const file = group.file;
  if (file === undefined) {
    return <span>{group.key}</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-3">
      <FileGroupButton path={file.path} pressed={openPath === file.path} setUrl={setUrl} />
      <VerdictBadge verdict={file.verdict} />
      {file.piStatus !== undefined && <VerdictBadge verdict={piStatusLabel(file.piStatus)} />}
      <span className="shrink-0 whitespace-nowrap font-mono text-xs text-ink-2">
        {pluralize(group.items.length, "finding")}
      </span>
    </span>
  );
};
