import { errorCodeMatchesStream, errorWordsFor } from "../errors/error-words.js";

/** Per-file tool chips in fixed order: AGW · Pi · gitleaks · FIO.
 * Servers with `ApiFileRow.tools` give each oss tool its own state;
 * a shared checked mark cannot identify the successful subtool. */

type ToolChipState = "unknown" | "checked" | "error" | "waiting" | "skipped" | "unselected";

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
  unknown: "?",
  checked: "✓",
  error: "!",
  waiting: "…",
  skipped: "⊘",
  unselected: "",
};

const WORDS: Readonly<Record<ToolChipState, string>> = {
  unknown: "unknown",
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

interface TitleArgs {
  readonly name: string;
  readonly state: ToolChipState;
  readonly stream: string;
  readonly errorCode: string | undefined;
  readonly viaOss: boolean;
}

interface ErrorTitleArgs {
  readonly name: string;
  readonly stream: string;
  readonly errorCode: string | undefined;
  readonly via: string;
}

const errorTitle = ({ name, stream, errorCode, via }: ErrorTitleArgs): string => {
  if (errorCode === undefined || !errorCodeMatchesStream(errorCode, stream)) {
    return `${name} couldn't check this file${via}`;
  }
  const words = errorWordsFor(errorCode);
  return `${name} couldn't check this file${via}: ${words.what} — ${words.why}. ${words.fix}`;
};

const titleOf = ({ name, state, stream, errorCode, viaOss }: TitleArgs): string => {
  const via = viaOss ? " (via oss)" : "";
  switch (state) {
    case "unknown":
      return `${name} status unknown${via}`;
    case "checked":
      return `${name} checked this file${via}`;
    case "error":
      return errorTitle({ name, stream, errorCode, via });
    case "waiting":
      return `${name} hasn't checked this file yet${via}`;
    case "skipped":
      return `${name} skipped this file${via}`;
    case "unselected":
      return `${name} was not selected for this scan`;
  }
};

type ChipDef = (typeof CHIP_TOOLS)[number];

interface ChipVariant {
  readonly viaOss: boolean;
  readonly errorCode: string | undefined;
}

const chipOf = (chip: ChipDef, state: ToolChipState, variant: ChipVariant): ToolChip => ({
  tool: chip.tool,
  label: chip.label,
  name: chip.name,
  state,
  glyph: GLYPHS[state],
  word: WORDS[state],
  viaOss: variant.viaOss,
  title: titleOf({
    name: chip.name,
    state,
    stream: chip.stream,
    errorCode: variant.errorCode,
    viaOss: variant.viaOss,
  }),
});

const chipFromTools = (
  chip: ChipDef,
  tools: Readonly<Record<string, string>>,
  errorCode: string | undefined,
): ToolChip => {
  const raw = chip.subtool === undefined ? undefined : tools[chip.subtool];
  const state = raw === "waiting" || raw === "unknown" ? raw : stateOf(raw, false);
  return chipOf(chip, state, { viaOss: false, errorCode });
};

interface StreamsArgs {
  readonly stream: string;
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode: string | undefined;
  readonly picked: ReadonlySet<string>;
  readonly ossTools: readonly string[] | undefined;
}

const chipFromStreams = (chip: ChipDef, args: StreamsArgs): ToolChip => {
  const { stream, streams, errorCode, picked, ossTools } = args;
  const streamPicked = picked.has(stream);
  const isPicked =
    streamPicked &&
    (chip.subtool === undefined || ossTools === undefined || ossTools.includes(chip.subtool));
  const state =
    chip.subtool !== undefined && !isPicked
      ? ("unselected" as const)
      : stateOf(streams[stream], isPicked);
  const ambiguous = chip.viaOss && state === "checked" && ossTools?.length !== 1;
  return chipOf(chip, ambiguous ? "unknown" : state, { viaOss: chip.viaOss, errorCode });
};

export interface ToolChipInput {
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode: string | undefined;
  readonly selected: readonly string[];
  readonly ossTools?: readonly string[];
  readonly tools?: Readonly<Record<string, string>>;
}

/** Four chips for one file: raw stream states plus the scan selection.
 * `ossTools` narrows the oss subtools (absent means the full set): an
 * unselected subtool reads `unselected`, never the oss state.
 * `tools` carries per-tool states from servers that know them; when
 * present, gitleaks/fio read their own entry instead of "via oss". */
export const toolChipsFor = ({
  streams,
  errorCode,
  selected,
  ossTools,
  tools,
}: ToolChipInput): readonly [ToolChip, ToolChip, ToolChip, ToolChip] => {
  const picked = new Set(selected);
  const context = { streams, errorCode, picked, ossTools };
  const chips = CHIP_TOOLS.map((chip) =>
    chip.subtool !== undefined && tools !== undefined
      ? chipFromTools(chip, tools, errorCode)
      : chipFromStreams(chip, { ...context, stream: chip.stream }),
  );
  const [agw, pi, gitleaks, fio] = chips;
  if (agw === undefined || pi === undefined || gitleaks === undefined || fio === undefined) {
    throw new Error("tool chip table lost a tool");
  }
  return [agw, pi, gitleaks, fio];
};
