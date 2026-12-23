import type { StreamOption } from "../../api/types.js";

/** Launch-time stream picker: detector streams as checkboxes, with OSS
 * sub-tools nested under their stream. Streams that failed preflight render
 * disabled with the reason visible. */

export interface StreamSelection {
  readonly streams: readonly string[];
  readonly ossTools: readonly string[];
}

const CHECK = "accent-accent";

const toggle = (list: readonly string[], id: string): readonly string[] =>
  list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

/** One OSS sub-tool row. A tool whose preflight failed renders unchecked
 * and cannot ride along in the emitted selection: the user cannot uncheck a
 * disabled box, and the launch request only checks that the list is
 * non-empty. */
interface ToolCheckboxProps {
  readonly tool: string;
  readonly option: StreamOption;
  readonly enabled: boolean;
  readonly value: StreamSelection;
  readonly onChange: (selection: StreamSelection) => void;
}

const ToolCheckbox = ({ tool, option, enabled, value, onChange }: ToolCheckboxProps) => {
  const available = enabled && option.toolPreflight?.[tool]?.ok !== false;
  return (
    <li>
      <label className="flex min-h-6 items-center gap-2 py-1 text-ink">
        <input
          type="checkbox"
          className={CHECK}
          disabled={!available}
          checked={available && value.ossTools.includes(tool)}
          onChange={() => {
            onChange({
              ...value,
              ossTools: toggle(value.ossTools, tool).filter(
                (id) => id === tool || (enabled && option.toolPreflight?.[id]?.ok !== false),
              ),
            });
          }}
        />
        <span className="font-mono text-xs">{tool === "fio" ? "fio names" : tool}</span>
      </label>
    </li>
  );
};

/** OSS sub-tool checkboxes nested under the `oss` stream row. */
interface OssToolListProps {
  readonly option: StreamOption;
  readonly tools: readonly string[];
  readonly enabled: boolean;
  readonly value: StreamSelection;
  readonly onChange: (selection: StreamSelection) => void;
}

const OssToolList = ({ option, tools, enabled, value, onChange }: OssToolListProps) => (
  <ul className="pl-6">
    {tools.map((tool) => (
      <ToolCheckbox
        key={tool}
        tool={tool}
        enabled={enabled}
        option={option}
        value={value}
        onChange={onChange}
      />
    ))}
  </ul>
);

const nextOssTools = ({
  option,
  value,
  checked,
  availableTools,
}: ToggleSelectionArgs): readonly string[] => {
  if (option.id !== "oss") {
    return value.ossTools;
  }
  return checked ? [] : [...availableTools];
};

interface ToggleSelectionArgs {
  readonly option: StreamOption;
  readonly value: StreamSelection;
  readonly checked: boolean;
  readonly availableTools: readonly string[];
}

/** Next selection when the stream checkbox flips: toggling `oss` applies
 * the full tool set on select and clears the sub-selection on deselect. */
const toggledSelection = ({
  option,
  value,
  checked,
  availableTools,
}: ToggleSelectionArgs): StreamSelection => ({
  ...value,
  streams: toggle(value.streams, option.id),
  ossTools: nextOssTools({ option, value, checked, availableTools }),
});

/** The stream's own checkbox row: label + id, disabled when preflight
 * reported the detector unavailable. */
const DetectorLabel = ({
  option,
  checked,
  available,
  onToggle,
}: {
  readonly option: StreamOption;
  readonly checked: boolean;
  readonly available: boolean;
  readonly onToggle: () => void;
}) => (
  <label
    className={`flex min-h-6 items-center gap-2 py-0.5 ${available ? "text-ink" : "text-ink-2"}`}
  >
    <input
      type="checkbox"
      className={CHECK}
      checked={checked}
      disabled={!available}
      onChange={onToggle}
    />
    <span>{option.label}</span>
    <span aria-hidden="true" className="font-mono text-xs text-ink-2">
      {option.id}
    </span>
  </label>
);

interface DetectorRowProps {
  readonly option: StreamOption;
  readonly value: StreamSelection;
  readonly onChange: (selection: StreamSelection) => void;
}

/** Per-stream status line: text first, never color or icon alone. An
 * unavailable stream is named with its reason; an unknown one stays
 * selectable with its warning; a confirmed one reads available. */
const DetectorNotes = ({
  option,
  available,
}: {
  readonly option: StreamOption;
  readonly available: boolean;
}) => {
  const reason = option.preflight?.reason;
  if (!available) {
    return <p className="pl-6 text-xs text-ink-2">✕ {reason ?? "unavailable"}</p>;
  }
  if (option.preflight?.state === "unknown" && reason !== undefined) {
    return <p className="pl-6 text-xs text-ink-2">… {reason}</p>;
  }
  if (option.preflight?.state === "ok") {
    return <p className="pl-6 text-xs text-ink-2">✓ available</p>;
  }
  if (reason !== undefined) {
    return <p className="pl-6 text-xs text-ink-2">⚠ {reason}</p>;
  }
  return null;
};

const DetectorRow = ({ option, value, onChange }: DetectorRowProps) => {
  const checked = value.streams.includes(option.id);
  const available = option.preflight?.ok !== false;
  const ossTools = option.tools ?? [];
  const availableTools = ossTools.filter((tool) => option.toolPreflight?.[tool]?.ok !== false);
  return (
    <li>
      <DetectorLabel
        option={option}
        checked={checked}
        available={available}
        onToggle={() => {
          onChange(toggledSelection({ option, value, checked, availableTools }));
        }}
      />
      <DetectorNotes option={option} available={available} />
      {ossTools.length > 0 && (
        <OssToolList
          option={option}
          tools={ossTools}
          enabled={checked}
          value={value}
          onChange={onChange}
        />
      )}
    </li>
  );
};

export const StreamCheckboxes = ({
  options,
  value,
  onChange,
}: {
  readonly options: readonly StreamOption[];
  readonly value: StreamSelection;
  readonly onChange: (selection: StreamSelection) => void;
}): React.JSX.Element => {
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="text-xs text-ink-2">Streams</legend>
        <ul>
          {options.map((option) => (
            <DetectorRow key={option.id} option={option} value={value} onChange={onChange} />
          ))}
        </ul>
      </fieldset>
    </div>
  );
};
