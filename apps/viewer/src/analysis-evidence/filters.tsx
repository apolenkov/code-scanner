// Filter bar, select controls and finding sort selector.
import { useEffect, useState } from "react";

import type { FindingSortBy } from "../model/model.js";

/** Filter select row. Option null = "all". */

export interface SelectSpec {
  readonly label: string;
  readonly value: string | null;
  readonly options: readonly string[];
  readonly formatOption?: (value: string) => string;
  readonly onChange: (value: string | null) => void;
}

export interface SelectFieldOptions {
  readonly label: string;
  readonly value: string | null;
  readonly options: readonly string[];
  readonly onChange: (value: string | null) => void;
  readonly formatOption?: (value: string) => string;
}

/** Builds a SelectSpec; the optional formatter lands only when present so
 * the object stays exactOptionalPropertyTypes-clean. */
export const selectField = ({
  label,
  value,
  options,
  onChange,
  formatOption,
}: SelectFieldOptions): SelectSpec => ({
  label,
  value,
  options,
  onChange,
  ...(formatOption === undefined ? {} : { formatOption }),
});

export const FilterSelect = ({ spec }: { readonly spec: SelectSpec }): React.JSX.Element => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    {spec.label}
    <select
      className="min-h-8 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
      value={spec.value ?? ""}
      onChange={(event) => {
        spec.onChange(event.target.value === "" ? null : event.target.value);
      }}
    >
      <option value="">All</option>
      {spec.options.map((option) => (
        <option key={option} value={option}>
          {spec.formatOption?.(option) ?? option}
        </option>
      ))}
    </select>
  </label>
);

const WIDE_QUERY = "(min-width: 640px)";

const isWide = (): boolean =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia(WIDE_QUERY).matches;

/** The summary is hidden from sm up, so a panel closed on a phone would
 * stay unreachable after the window widens: reopen it on that transition. */
const useReopenWhenWide = (setOpen: (open: boolean) => void): void => {
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(WIDE_QUERY);
    const onChange = () => {
      if (media.matches) setOpen(true);
    };
    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
    };
  }, [setOpen]);
};

/** Filters sit in a disclosure that starts closed on phones, so results are
 * the first thing on a 375px screen; wide screens show them open. */
export const FilterBar = ({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element => {
  const [open, setOpen] = useState(isWide);
  useReopenWhenWide(setOpen);
  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="border-b border-zinc-800"
    >
      <summary className="min-h-10 cursor-pointer px-4 py-2 text-sm text-zinc-300 sm:hidden">
        Filters and Sorting
      </summary>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">{children}</div>
    </details>
  );
};

const SORT_OPTIONS: readonly { value: FindingSortBy; label: string }[] = [
  { value: "severity", label: "Severity" },
  { value: "file", label: "File Path" },
  { value: "source", label: "Source" },
];

export const FindingSortSelect = ({
  value,
  onChange,
}: {
  readonly value: FindingSortBy;
  readonly onChange: (value: FindingSortBy) => void;
}): React.JSX.Element => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    Sort Findings By
    <select
      className="min-h-8 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
      value={value}
      onChange={(event) => {
        onChange(event.target.value as FindingSortBy);
      }}
    >
      {SORT_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </label>
);
