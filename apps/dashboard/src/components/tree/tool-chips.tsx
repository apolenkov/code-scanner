/** Per-file tool chips: AGW · Pi · gitleaks · FIO in fixed order.
 * Checked files read ✓, files a tool could not check read `!` with the
 * reason on hover and in the inspector, untouched files read `…`,
 * skipped read ⊘, unselected tools render dimmed. Below 480 px the group
 * drops under the file name so all four chips stay visible. */

import { toolChipsFor } from "../../model/tool-chips.js";

const CHIP_BASE =
  "inline-flex items-center gap-px rounded-[2px] border px-1 font-mono text-[10px] leading-4";

const CHIP_STATE_CLASSES: Readonly<Record<string, string>> = {
  checked: "border-rule text-ok",
  error: "border-sev-medium text-sev-medium",
  waiting: "border-rule text-run",
  skipped: "border-rule text-ink-2",
  unselected: "border-rule text-ink-2 opacity-60",
};

const chipClasses = (state: string): string =>
  `${CHIP_BASE} ${CHIP_STATE_CLASSES[state] ?? "border-rule text-ink-2"}`;

export const FileToolChips = ({
  node,
  selectedStreams,
  ossTools,
}: {
  readonly node: {
    readonly isFile: boolean;
    readonly streams: Readonly<Record<string, string>>;
    readonly errorCode?: string;
    readonly tools?: Readonly<Record<string, string>>;
  };
  readonly selectedStreams: readonly string[];
  readonly ossTools?: readonly string[];
}) =>
  node.isFile ? (
    <ToolChips
      streams={node.streams}
      {...(node.errorCode === undefined ? {} : { errorCode: node.errorCode })}
      selected={selectedStreams}
      {...(ossTools === undefined ? {} : { ossTools })}
      {...(node.tools === undefined ? {} : { tools: node.tools })}
    />
  ) : (
    <span className="max-[479px]:hidden" />
  );

export const ToolChips = ({
  streams,
  errorCode,
  selected,
  ossTools,
  tools,
}: {
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode?: string;
  readonly selected: readonly string[];
  readonly ossTools?: readonly string[];
  readonly tools?: Readonly<Record<string, string>>;
}) => (
  <span
    role="group"
    aria-label="tool states"
    className="flex min-w-0 flex-wrap items-center gap-0.5 max-[479px]:order-last max-[479px]:col-[3/-1]"
  >
    {toolChipsFor(streams, errorCode, selected, ossTools, tools).map((chip) => (
      <span
        key={chip.tool}
        role="img"
        title={chip.title}
        aria-label={`${chip.name}: ${chip.word}`}
        className={chipClasses(chip.state)}
      >
        <span aria-hidden="true">
          {chip.label}
          {chip.glyph === "" ? "" : ` ${chip.glyph}`}
        </span>
      </span>
    ))}
  </span>
);
