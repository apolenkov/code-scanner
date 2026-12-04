import { errorCodeMatchesStream, errorWordsFor } from "./error-words.js";

/** Per-file tool chips in fixed order: AGW · Pi · gitleaks · FIO.
 * Servers with `ApiFileRow.tools` give each oss tool its own state;
 * older rows fall back to the oss stream state with a "via oss" note. */

type ToolChipState = "checked" | "error" | "waiting" | "skipped" | "unselected";

type ChipTool = "agw" | "pi" | "gitleaks" | "fio";

interface ToolChip {
  readonly tool: ChipTool;
  readonly label: string;
  readonly name: string;
  readonly state: ToolChipState;
  readonly glyph: string;
  readonly word: string;
  readonly viaOss: boolean;
  readonly title: string;
}

const CHIP_TOOLS: readonly {
  readonly tool: ChipTool;
  readonly label: string;
  readonly name: string;
  readonly stream: string;
  readonly viaOss: boolean;
  readonly subtool?: string;
}[] = [
  {
    tool: "agw",
    label: "Anonymization gateway",
    name: "Anonymization gateway",
    stream: "agw",
    viaOss: false,
  },
  { tool: "pi", label: "Pi", name: "Pi", stream: "pi", viaOss: false },
  {
    tool: "gitleaks",
    label: "GL",
    name: "gitleaks",
    stream: "oss",
    viaOss: true,
    subtool: "gitleaks",
  },
  {
    tool: "fio",
    label: "FIO",
    name: "fio names",
    stream: "oss",
    viaOss: true,
    subtool: "fio",
  },
];

const GLYPHS: Readonly<Record<ToolChipState, string>> = {
  checked: "✓",
  error: "!",
  waiting: "…",
  skipped: "⊘",
  unselected: "",
};

const WORDS: Readonly<Record<ToolChipState, string>> = {
  checked: "checked",
  error: "couldn't check",
  waiting: "waiting",
  skipped: "skipped",
  unselected: "not selected",
};

const stateOf = (raw: string | undefined, selected: boolean): ToolChipState => {
  if (raw === "checked" || raw === "error" || raw === "skipped") {
    return raw;
  }
  return selected ? "waiting" : "unselected";
};

const titleOf = (
  name: string,
  state: ToolChipState,
  stream: string,
  errorCode: string | undefined,
  viaOss: boolean,
): string => {
  const via = viaOss ? " (via oss)" : "";
  switch (state) {
    case "checked":
      return `${name} checked this file${via}`;
    case "error": {
      if (
        errorCode === undefined ||
        !errorCodeMatchesStream(errorCode, stream)
      ) {
        return `${name} couldn't check this file${via}`;
      }
      const words = errorWordsFor(errorCode);
      return `${name} couldn't check this file${via}: ${words.what} — ${words.why}. ${words.fix}`;
    }
    case "waiting":
      return `${name} hasn't checked this file yet${via}`;
    case "skipped":
      return `${name} skipped this file${via}`;
    case "unselected":
      return `${name} was not selected for this scan`;
  }
};

type ChipDef = (typeof CHIP_TOOLS)[number];

const chipFromTools = (
  chip: ChipDef,
  tools: Readonly<Record<string, string>>,
  errorCode: string | undefined,
): ToolChip => {
  const raw = chip.subtool === undefined ? undefined : tools[chip.subtool];
  const state =
    raw === "checked" || raw === "error" || raw === "skipped"
      ? raw
      : ("unselected" as const);
  return {
    tool: chip.tool,
    label: chip.label,
    name: chip.name,
    state,
    glyph: GLYPHS[state],
    word: WORDS[state],
    viaOss: false,
    title: titleOf(chip.name, state, chip.stream, errorCode, false),
  };
};

const chipFromStreams = (
  chip: ChipDef,
  streams: Readonly<Record<string, string>>,
  errorCode: string | undefined,
  picked: ReadonlySet<string>,
  ossTools: readonly string[] | undefined,
): ToolChip => {
  const streamPicked = picked.has(chip.stream);
  const isPicked =
    streamPicked &&
    (chip.subtool === undefined ||
      ossTools === undefined ||
      ossTools.includes(chip.subtool));
  const state =
    chip.subtool !== undefined && !isPicked
      ? ("unselected" as const)
      : stateOf(streams[chip.stream], isPicked);
  return {
    tool: chip.tool,
    label: chip.label,
    name: chip.name,
    state,
    glyph: GLYPHS[state],
    word: WORDS[state],
    viaOss: chip.viaOss,
    title: titleOf(chip.name, state, chip.stream, errorCode, chip.viaOss),
  };
};

/** Four chips for one file: raw stream states plus the scan selection.
 * `ossTools` narrows the oss subtools (absent means the full set): an
 * unselected subtool reads `unselected`, never the oss state.
 * `tools` carries per-tool states from servers that know them; when
 * present, gitleaks/fio read their own entry instead of "via oss". */
export const toolChipsFor = (
  streams: Readonly<Record<string, string>>,
  errorCode: string | undefined,
  selected: readonly string[],
  ossTools?: readonly string[],
  tools?: Readonly<Record<string, string>>,
): readonly [ToolChip, ToolChip, ToolChip, ToolChip] => {
  const picked = new Set(selected);
  const chips = CHIP_TOOLS.map((chip) =>
    chip.subtool !== undefined && tools !== undefined
      ? chipFromTools(chip, tools, errorCode)
      : chipFromStreams(chip, streams, errorCode, picked, ossTools),
  );
  const [agw, pi, gitleaks, fio] = chips;
  if (
    agw === undefined ||
    pi === undefined ||
    gitleaks === undefined ||
    fio === undefined
  ) {
    throw new Error("tool chip table lost a tool");
  }
  return [agw, pi, gitleaks, fio];
};
