import { useRef } from "react";

import type { FsEntry } from "../../api/types.js";
import { OptionRow } from "./folder-option-row.js";

/** Subfolder listbox with roving tabindex (one tab stop, like the scan
 * tree): arrows move and focus, Enter drills in, Backspace climbs up. */

interface RowContext {
  readonly entries: readonly FsEntry[];
  readonly move: (from: number, delta: -1 | 1) => void;
  readonly onActive: (index: number) => void;
  readonly onOpen: (path: string) => void;
  readonly onUp: () => void;
}

const rowKey = (
  event: React.KeyboardEvent<HTMLLIElement>,
  index: number,
  ctx: RowContext,
): void => {
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      ctx.move(index, 1);
      return;
    case "ArrowUp":
      event.preventDefault();
      ctx.move(index, -1);
      return;
    case "Enter": {
      const entry = ctx.entries[index];
      if (entry !== undefined) {
        ctx.onOpen(entry.path);
      }
      return;
    }
    case "Backspace":
      event.preventDefault();
      ctx.onUp();
      return;
    default:
      return;
  }
};

const rowHandlers = (
  entry: FsEntry,
  index: number,
  ctx: RowContext,
): Pick<React.ComponentProps<typeof OptionRow>, "onSelect" | "onKey" | "onHover"> => ({
  onSelect: () => {
    ctx.onOpen(entry.path);
  },
  onKey: (event) => {
    rowKey(event, index, ctx);
  },
  onHover: () => {
    ctx.onActive(index);
  },
});

interface RowFocusArgs {
  readonly entries: readonly FsEntry[];
  readonly onActive: (index: number) => void;
  readonly active: number;
  readonly onFocusReady: (element: HTMLElement | null) => void;
}

/** Row focus registry: arrows move and focus, Enter drills in. */
const useRowFocus = ({ entries, onActive, active, onFocusReady }: RowFocusArgs) => {
  const listRef = useRef<HTMLUListElement>(null);
  const move = (from: number, delta: -1 | 1): void => {
    const next = Math.min(Math.max(from + delta, 0), entries.length - 1);
    onActive(next);
    const options = listRef.current?.querySelectorAll<HTMLLIElement>('[role="option"]');
    options?.[next]?.focus();
  };
  const ref =
    (index: number) =>
    (element: HTMLLIElement | null): void => {
      if (element !== null && index === active) onFocusReady(element);
    };
  return { listRef, move, ref };
};

interface FolderOptionsProps {
  readonly entries: readonly FsEntry[];
  readonly active: number;
  readonly onActive: (index: number) => void;
  readonly onOpen: (path: string) => void;
  readonly onUp: () => void;
  readonly onFocusReady: (element: HTMLElement | null) => void;
}

const EmptyOptions = ({
  onUp,
  onFocusReady,
}: Pick<FolderOptionsProps, "onUp" | "onFocusReady">) => (
  <div
    role="listbox"
    aria-label="Subfolders"
    ref={onFocusReady}
    tabIndex={0}
    onKeyDown={(event) => {
      if (event.key === "Backspace") {
        event.preventDefault();
        onUp();
      }
    }}
    className="border border-control px-2 py-6 text-center text-xs text-ink-2"
  >
    No subfolders
  </div>
);

export const FolderOptions = (props: FolderOptionsProps): React.JSX.Element => {
  const { entries, active, onActive, onOpen, onUp, onFocusReady } = props;
  const { listRef, move, ref } = useRowFocus({ entries, onActive, active, onFocusReady });
  const ctx: RowContext = { entries, move, onActive, onOpen, onUp };
  if (entries.length === 0) {
    return <EmptyOptions onUp={onUp} onFocusReady={onFocusReady} />;
  }
  return (
    <ul
      ref={listRef}
      role="listbox"
      aria-label="Subfolders"
      className="max-h-64 overflow-y-auto border border-control"
    >
      {entries.map((entry, index) => (
        <OptionRow
          key={entry.path}
          entry={entry}
          selected={index === active}
          tabStop={index === active}
          focusRef={ref(index)}
          {...rowHandlers(entry, index, ctx)}
        />
      ))}
    </ul>
  );
};
