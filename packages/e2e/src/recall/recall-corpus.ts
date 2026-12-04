// Deterministic generator of the labelled recall corpus (OpenSpec capability
// recall-corpus). `buildRecallCorpus(seed)` is pure: the same seed gives the
// same bytes, labels and planted values. `writeRecallCorpus` lays the result
// out as `<root>/repo/**` (the only tree a scanner or Pi may see) plus
// `<root>/labels.jsonl` and `<root>/manifest.json` BESIDE it, never inside.

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { archiveOf, isArchiveLayout } from "./recall-archive.js";
import type { CaseSpec, FileSpec } from "./recall-bank.fixture.js";
import { FILE_SPECS, FORMATS } from "./recall-bank.fixture.js";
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
} from "./recall-render.js";
import type { Rng } from "./recall-rng.js";
import { createRng } from "./recall-rng.js";
import type { RecallLabel } from "./recall-types.js";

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

interface Ctx {
  readonly spec: FileSpec;
  readonly rng: Rng;
  readonly lines: string[];
  readonly labels: RecallLabel[];
  readonly planted: Map<string, string>;
}

const sha256 = (bytes: Buffer): string =>
  createHash("sha256").update(bytes).digest("hex");

const labelOf = (
  spec: FileSpec,
  item: CaseSpec,
  caseId: string,
  span: RecallLabel["span"],
  path: string,
): RecallLabel => ({
  caseId,
  family: item.family,
  path,
  truth:
    item.expectedBy.length === 0 && item.knownGap === undefined
      ? "hard-neg"
      : "pos",
  kind: item.kind,
  span,
  expectedBy: item.expectedBy,
  format: spec.format,
  encoding: spec.encoding ?? "utf8",
  placement: spec.layout ?? item.placement ?? "inline",
});

/** Records the label (and the copy's label) and plants the case lines. */
const emitCase = (ctx: Ctx, item: CaseSpec, index: number): void => {
  const { spec, rng, lines } = ctx;
  const fmt = FORMATS[spec.format];
  const caseId = `${spec.id}.${index}`;
  const value = valueOf(item, rng);
  const rendered = renderCase(fmt, item, value);
  const base = lines.length;
  lines.push(
    ...(spec.layout === "long-line"
      ? [longLine(fmt, rendered.lines.join(" "), spec.format)]
      : rendered.lines),
  );
  const span = {
    startLine: base + rendered.first + 1,
    endLine: base + rendered.last + 1,
  };
  const targets = [
    { id: caseId, path: spec.path },
    ...(spec.copyPath === undefined
      ? []
      : [{ id: `${caseId}@copy`, path: spec.copyPath }]),
  ];
  for (const target of targets) {
    ctx.planted.set(target.id, value);
    ctx.labels.push(labelOf(spec, item, target.id, span, target.path));
  }
};

const addFiller = (ctx: Ctx, count: number): void => {
  const fmt = FORMATS[ctx.spec.format];
  for (const _ of Array.from({ length: count })) {
    ctx.lines.push(fillerLine(fmt, ctx.rng));
  }
};

const bulkTarget = (layout: FileSpec["layout"]): number | undefined =>
  layout === "tail-100k"
    ? TAIL_TARGET_BYTES
    : layout === "large"
      ? LARGE_TARGET_BYTES
      : layout === "windowed"
        ? WINDOWED_TARGET_BYTES
        : undefined;

const buildTextFile = (spec: FileSpec, seed: string): BuiltSpecFile => {
  const ctx: Ctx = {
    spec,
    rng: createRng(`${seed}/${spec.id}`),
    lines: [],
    labels: [],
    planted: new Map(),
  };
  const fmt = FORMATS[spec.format];
  const indexed = spec.cases.map((item, index) => ({ item, index }));
  const at = (placement: string): typeof indexed =>
    indexed.filter(({ item }) => (item.placement ?? "inline") === placement);
  for (const { item, index } of at("header")) emitCase(ctx, item, index);
  ctx.lines.push(
    ...fmt.open,
    fmt.assign("build_serial", ctx.rng.str(DIGITS, SERIAL_DIGITS)),
  );
  const bulk = bulkTarget(spec.layout);
  if (bulk === undefined) {
    addFiller(ctx, FILLER_MIN + ctx.rng.int(FILLER_SPREAD));
  } else {
    fillToBytes(ctx.lines, fmt, ctx.rng, bulk);
  }
  for (const { item, index } of at("inline")) {
    emitCase(ctx, item, index);
    addFiller(ctx, 1 + ctx.rng.int(GAP_SPREAD));
  }
  ctx.lines.push(...fmt.close);
  for (const { item, index } of at("footer")) emitCase(ctx, item, index);
  return {
    bytes: encodeLines(ctx.lines, spec.encoding),
    labels: ctx.labels,
    planted: ctx.planted,
  };
};

/** `binary` and the archive layouts: one case, one planted value. */
const buildBinaryFile = (spec: FileSpec, seed: string): BuiltSpecFile => {
  const rng = createRng(`${seed}/${spec.id}`);
  const item = spec.cases[0];
  if (item === undefined)
    throw new Error(`${spec.id}: binary file needs a case`);
  const value = valueOf(item, rng);
  const caseId = `${spec.id}.0`;
  // Archive: the lines are those of the text file INSIDE the archive.
  const archive = isArchiveLayout(spec.layout)
    ? archiveOf(spec.layout, item, value)
    : undefined;
  const span = archive
    ? { startLine: archive.first + 1, endLine: archive.last + 1 }
    : { startLine: 1, endLine: 1 };
  return {
    bytes: archive?.bytes ?? binaryFile(rng, value),
    labels: [labelOf(spec, item, caseId, span, spec.path)],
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
      [spec.path, ...(spec.copyPath === undefined ? [] : [spec.copyPath])].map(
        (path) => ({
          path,
          bytes: file.bytes,
          sha256: sha256(file.bytes),
          clean: spec.cases.length === 0,
        }),
      ),
    ),
    labels: built.flatMap(({ file }) => file.labels),
    planted: new Map(built.flatMap(({ file }) => [...file.planted])),
  };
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
  await Promise.all(
    built.files.map(async (file) => {
      const target = join(repoDir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.bytes);
    }),
  );
  const labelsPath = join(root, "labels.jsonl");
  const manifestPath = join(root, "manifest.json");
  const manifest = {
    seed,
    generatorVersion: RECALL_GENERATOR_VERSION,
    files: built.files.map(({ path, sha256: hash, bytes }) => ({
      path,
      sha256: hash,
      bytes: bytes.length,
    })),
    clean: built.files.filter((file) => file.clean).map((file) => file.path),
  };
  await writeFile(
    labelsPath,
    `${built.labels.map((label) => JSON.stringify(label)).join("\n")}\n`,
    "utf8",
  );
  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, JSON_INDENT)}\n`,
    "utf8",
  );
  return { ...built, root, repoDir, labelsPath, manifestPath };
};
