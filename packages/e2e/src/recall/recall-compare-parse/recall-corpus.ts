// Deterministic generator of the labelled recall corpus (OpenSpec capability
// recall-corpus). `buildRecallCorpus(seed)` is pure: the same seed gives the
// same bytes, labels and planted values. `writeRecallCorpus` lays the result
// out as `<root>/repo/**` (the only tree a scanner or Pi may see) plus
// `<root>/labels.jsonl` and `<root>/manifest.json` BESIDE it, never inside.

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { archiveOf, isArchiveLayout } from "../recall-archive/recall-archive.js";
import type { CaseSpec, FileLayout, FileSpec } from "../recall-archive/recall-bank.fixture.js";
import { FILE_SPECS, FORMATS } from "../recall-archive/recall-bank.fixture.js";
import {
  binaryFile,
  encodeLines,
  fillerLine,
  fillToBytes,
  LARGE_TARGET_BYTES,
  longLine,
  renderCase,
  TAIL_TARGET_BYTES,
  valueOf,
  WINDOWED_TARGET_BYTES,
} from "../recall-metrics/recall-render.js";
import type { Rng } from "../recall-metrics/recall-rng.js";
import { createRng } from "../recall-metrics/recall-rng.js";
import type { RecallLabel } from "../recall-metrics/recall-types.js";

/** Bump when the layout or the composition changes (recorded in the manifest). */
const RECALL_GENERATOR_VERSION = 2;
export const RECALL_DEFAULT_SEED = "recall-v1";

const SERIAL_DIGITS = 12;
const DIGITS = "0123456789";
const FILLER_MIN = 3;
const FILLER_SPREAD = 4;
const GAP_SPREAD = 3;
const JSON_INDENT = 2;

export interface BuiltFile {
  readonly path: string;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly clean: boolean;
}

export interface BuiltRecallCorpus {
  readonly files: readonly BuiltFile[];
  readonly labels: readonly RecallLabel[];
  /** caseId -> the value that was planted (kept in memory only). */
  readonly planted: ReadonlyMap<string, string>;
}

export interface WrittenRecallCorpus extends BuiltRecallCorpus {
  readonly root: string;
  readonly repoDir: string;
  readonly labelsPath: string;
  readonly manifestPath: string;
}

interface BuiltSpecFile {
  readonly bytes: Buffer;
  readonly labels: readonly RecallLabel[];
  readonly planted: ReadonlyMap<string, string>;
}

interface TextContext {
  readonly spec: FileSpec;
  readonly rng: Rng;
}

interface TextState {
  readonly lines: readonly string[];
  readonly labels: readonly RecallLabel[];
  readonly planted: ReadonlyMap<string, string>;
}

interface IndexedCase {
  readonly item: CaseSpec;
  readonly index: number;
}

interface LabelTarget {
  readonly caseId: string;
  readonly path: string;
  readonly span: RecallLabel["span"];
}

const EMPTY_TEXT_STATE: TextState = { lines: [], labels: [], planted: new Map() };

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const labelOf = (spec: FileSpec, item: CaseSpec, target: LabelTarget): RecallLabel => ({
  caseId: target.caseId,
  family: item.family,
  path: target.path,
  truth: item.expectedBy.length === 0 && item.knownGap === undefined ? "hard-neg" : "pos",
  kind: item.kind,
  span: target.span,
  expectedBy: item.expectedBy,
  format: spec.format,
  encoding: spec.encoding ?? "utf8",
  placement: spec.layout ?? item.placement ?? "inline",
});

const caseTargets = (spec: FileSpec, caseId: string): readonly Omit<LabelTarget, "span">[] => [
  { caseId, path: spec.path },
  ...(spec.copyPath === undefined ? [] : [{ caseId: `${caseId}@copy`, path: spec.copyPath }]),
];

const appendLines = (state: TextState, lines: readonly string[]): TextState => ({
  ...state,
  lines: [...state.lines, ...lines],
});

/** Records the label (and the copy's label) and plants the case lines. */
const emitCase = (state: TextState, ctx: TextContext, entry: IndexedCase): TextState => {
  const { spec, rng } = ctx;
  const fmt = FORMATS[spec.format];
  const caseId = `${spec.id}.${String(entry.index)}`;
  const value = valueOf(entry.item, rng);
  const rendered = renderCase(fmt, entry.item, value);
  const base = state.lines.length;
  const plantedLines =
    spec.layout === "long-line"
      ? [longLine(fmt, rendered.lines.join(" "), spec.format)]
      : rendered.lines;
  const span = {
    startLine: base + rendered.first + 1,
    endLine: base + rendered.last + 1,
  };
  const targets = caseTargets(spec, caseId);
  return {
    lines: [...state.lines, ...plantedLines],
    labels: [
      ...state.labels,
      ...targets.map((target) => labelOf(spec, entry.item, { ...target, span })),
    ],
    planted: new Map([
      ...state.planted,
      ...targets.map((target): [string, string] => [target.caseId, value]),
    ]),
  };
};

const emitCases = (
  ctx: TextContext,
  state: TextState,
  entries: readonly IndexedCase[],
): TextState => entries.reduce((acc, entry) => emitCase(acc, ctx, entry), state);

const addFiller = (ctx: TextContext, state: TextState, count: number): TextState => {
  const fmt = FORMATS[ctx.spec.format];
  const fillers = Array.from({ length: count }, () => fillerLine(fmt, ctx.rng));
  return appendLines(state, fillers);
};

const emitInline = (
  ctx: TextContext,
  state: TextState,
  entries: readonly IndexedCase[],
): TextState =>
  entries.reduce((acc, entry) => {
    const withCase = emitCase(acc, ctx, entry);
    return addFiller(ctx, withCase, 1 + ctx.rng.int(GAP_SPREAD));
  }, state);

const BULK_TARGETS: Readonly<Partial<Record<FileLayout, number>>> = {
  "tail-100k": TAIL_TARGET_BYTES,
  large: LARGE_TARGET_BYTES,
  windowed: WINDOWED_TARGET_BYTES,
};

const bulkTarget = (layout: FileLayout | undefined): number | undefined =>
  layout === undefined ? undefined : BULK_TARGETS[layout];

const buildTextFile = (spec: FileSpec, seed: string): BuiltSpecFile => {
  const fmt = FORMATS[spec.format];
  const ctx: TextContext = { spec, rng: createRng(`${seed}/${spec.id}`) };
  const indexed = spec.cases.map((item, index): IndexedCase => ({ item, index }));
  const at = (placement: string): readonly IndexedCase[] =>
    indexed.filter(({ item }) => (item.placement ?? "inline") === placement);
  const opened = appendLines(emitCases(ctx, EMPTY_TEXT_STATE, at("header")), [
    ...fmt.open,
    fmt.assign("build_serial", ctx.rng.str(DIGITS, SERIAL_DIGITS)),
  ]);
  const bulk = bulkTarget(spec.layout);
  const filled =
    bulk === undefined
      ? addFiller(ctx, opened, FILLER_MIN + ctx.rng.int(FILLER_SPREAD))
      : { ...opened, lines: fillToBytes(opened.lines, { fmt, rng: ctx.rng, target: bulk }) };
  const closed = appendLines(emitInline(ctx, filled, at("inline")), fmt.close);
  const done = emitCases(ctx, closed, at("footer"));
  return {
    bytes: encodeLines(done.lines, spec.encoding),
    labels: done.labels,
    planted: done.planted,
  };
};

/** `binary` and the archive layouts: one case, one planted value. */
const buildBinaryFile = (spec: FileSpec, seed: string): BuiltSpecFile => {
  const rng = createRng(`${seed}/${spec.id}`);
  const item = spec.cases[0];
  if (item === undefined) throw new Error(`${spec.id}: binary file needs a case`);
  const value = valueOf(item, rng);
  const caseId = `${spec.id}.0`;
  // Archive: the lines are those of the text file INSIDE the archive.
  const archive = isArchiveLayout(spec.layout) ? archiveOf(spec.layout, item, value) : undefined;
  const span = archive
    ? { startLine: archive.first + 1, endLine: archive.last + 1 }
    : { startLine: 1, endLine: 1 };
  return {
    bytes: archive?.bytes ?? binaryFile(rng, value),
    labels: [labelOf(spec, item, { caseId, path: spec.path, span })],
    planted: new Map([[caseId, value]]),
  };
};

const buildSpecFile = (spec: FileSpec, seed: string): BuiltSpecFile =>
  spec.layout === "binary" || isArchiveLayout(spec.layout)
    ? buildBinaryFile(spec, seed)
    : buildTextFile(spec, seed);

export const buildRecallCorpus = (seed: string): BuiltRecallCorpus => {
  const built = FILE_SPECS.map((spec) => ({
    spec,
    file: buildSpecFile(spec, seed),
  }));
  return {
    files: built.flatMap(({ spec, file }) =>
      [spec.path, ...(spec.copyPath === undefined ? [] : [spec.copyPath])].map((path) => ({
        path,
        bytes: file.bytes,
        sha256: sha256(file.bytes),
        clean: spec.cases.length === 0,
      })),
    ),
    labels: built.flatMap(({ file }) => file.labels),
    planted: new Map(built.flatMap(({ file }) => [...file.planted])),
  };
};

const writeCorpusFiles = async (repoDir: string, files: readonly BuiltFile[]): Promise<void> => {
  await Promise.all(
    files.map(async (file) => {
      const target = join(repoDir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.bytes);
    }),
  );
};

const manifestOf = (seed: string, files: readonly BuiltFile[]): Record<string, unknown> => ({
  seed,
  generatorVersion: RECALL_GENERATOR_VERSION,
  files: files.map(({ path, sha256: hash, bytes }) => ({
    path,
    sha256: hash,
    bytes: bytes.length,
  })),
  clean: files.filter((file) => file.clean).map((file) => file.path),
});

const writeCorpusMetadata = async (
  root: string,
  seed: string,
  built: BuiltRecallCorpus,
): Promise<{ readonly labelsPath: string; readonly manifestPath: string }> => {
  const labelsPath = join(root, "labels.jsonl");
  const manifestPath = join(root, "manifest.json");
  const labels = `${built.labels.map((label) => JSON.stringify(label)).join("\n")}\n`;
  const manifest = `${JSON.stringify(manifestOf(seed, built.files), null, JSON_INDENT)}\n`;
  await writeFile(labelsPath, labels, "utf8");
  await writeFile(manifestPath, manifest, "utf8");
  return { labelsPath, manifestPath };
};

/** Writes the corpus under a fresh `codescan-e2e-recall-*` temp directory.
 * The caller removes `root` (see removeTempDir). */
export const writeRecallCorpus = async (
  seed: string,
  parentDir: string = tmpdir(),
): Promise<WrittenRecallCorpus> => {
  const built = buildRecallCorpus(seed);
  const root = await mkdtemp(join(parentDir, "codescan-e2e-recall-"));
  const repoDir = join(root, "repo");
  await writeCorpusFiles(repoDir, built.files);
  const paths = await writeCorpusMetadata(root, seed, built);
  return { ...built, root, repoDir, ...paths };
};
