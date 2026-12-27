import type { ApiFileRow } from "../../../api/types.js";
import { formatCount } from "../../../model/format.js";
import type { ToolLane } from "../../../model/progress/tools-summary.js";

const toolCounts = (
  fileRows: readonly ApiFileRow[] | undefined,
  tool: string,
):
  | {
      readonly checked: number;
      readonly skipped: number;
      readonly errors: number;
    }
  | undefined => {
  const states =
    fileRows
      ?.map((row) => row.tools?.[tool])
      .filter(
        (state): state is "checked" | "skipped" | "error" =>
          state === "checked" || state === "skipped" || state === "error",
      ) ?? [];
  if (states.length === 0) return undefined;
  return {
    checked: states.filter((state) => state === "checked").length,
    skipped: states.filter((state) => state === "skipped").length,
    errors: states.filter((state) => state === "error").length,
  };
};

const pendingText = (state: string | undefined) => (state === undefined ? "" : ` · ${state}`);
const toolName = (tool: string) => (tool === "gitleaks" ? "gitleaks" : "fio names");
const pendingState = (rows: readonly ApiFileRow[] | undefined, tool: string) =>
  rows?.find((row) => row.tools?.[tool] === "waiting" || row.tools?.[tool] === "unknown")?.tools?.[
    tool
  ];
const SubtoolLine = ({
  tool,
  lane,
  fileRows,
}: {
  readonly tool: string;
  readonly lane: ToolLane;
  readonly fileRows?: readonly ApiFileRow[];
}) => {
  const counts = toolCounts(fileRows, tool);
  const name = toolName(tool);
  const state = pendingState(fileRows, tool);
  if (state !== undefined && counts === undefined) return <p>{`${name} — ${state}`}</p>;
  if (counts === undefined) {
    return (
      <p>
        {name} — {lane.word} (via oss:{" "}
        {tool === "gitleaks" ? "one pass over the repo" : "no per-file progress yet"})
      </p>
    );
  }
  return (
    <p>
      {name} — ✓{formatCount(counts.checked)} ⊘{formatCount(counts.skipped)} !
      {formatCount(counts.errors)}
      {pendingText(state)}
    </p>
  );
};

export const OssSubtools = ({
  lane,
  ossTools,
  fileRows,
}: {
  readonly lane: ToolLane;
  readonly ossTools?: readonly string[];
  readonly fileRows?: readonly ApiFileRow[];
}): React.JSX.Element | null => {
  const recorded = fileRows?.flatMap((row) => Object.keys(row.tools ?? {})) ?? [];
  const names = [...new Set([...(ossTools ?? ["gitleaks", "fio"]), ...recorded])].filter(
    (tool) => tool === "gitleaks" || tool === "fio",
  );
  if (names.length === 0) return null;
  return (
    <div className="ml-4 space-y-0.5 text-ink-2">
      {names.map((tool) => (
        <SubtoolLine
          key={tool}
          tool={tool}
          lane={lane}
          {...(fileRows === undefined ? {} : { fileRows })}
        />
      ))}
    </div>
  );
};
