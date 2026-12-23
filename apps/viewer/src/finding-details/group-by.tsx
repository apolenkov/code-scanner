// Group-by selector for findings.
import type { GroupBy } from "../model/model.js";

const GROUP_OPTIONS: readonly { value: GroupBy; label: string }[] = [
  { value: "none", label: "No Grouping" },
  { value: "file", label: "By File" },
  { value: "kind", label: "By Kind" },
  { value: "detector", label: "By Source" },
  { value: "severity", label: "By Severity" },
  { value: "directory", label: "By Directory" },
];

export const GROUP_VALUES: readonly GroupBy[] = GROUP_OPTIONS.map(({ value }) => value);

export const GroupBySelect = ({
  value,
  onChange,
}: {
  readonly value: GroupBy;
  readonly onChange: (value: GroupBy) => void;
}): React.JSX.Element => (
  <label className="flex items-center gap-2 text-xs text-zinc-400">
    Group
    <select
      className="min-h-8 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
      value={value}
      onChange={(event) => {
        onChange(event.target.value as GroupBy);
      }}
    >
      {GROUP_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </label>
);
