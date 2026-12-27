import { describe, expect, it } from "vitest";

import { buildFileTree, toTreeEntries } from "./file-tree.js";
import {
  CHILD_LIMIT,
  type FailedTool,
  flattenVisible,
  problemPaths,
  type TreeFilter,
} from "./tree-visible.js";

const row = (path: string, verdict = "clean") => ({ path, verdict });

const treeOf = (
  files: readonly { readonly path: string; readonly verdict: string }[],
  findings: readonly {
    readonly paths: readonly string[];
    readonly severity: string;
  }[] = [],
) => buildFileTree(toTreeEntries(files, findings));

const namesOf = (
  root: ReturnType<typeof buildFileTree>,
  filter: TreeFilter,
  extra: {
    readonly query?: string;
    readonly failedTool?: FailedTool | null;
    readonly ossTools?: readonly string[];
  } = {},
) =>
  flattenVisible({
    root,
    open: new Set(),
    filter,
    query: extra.query ?? "",
    ...(extra.failedTool === undefined ? {} : { failedTool: extra.failedTool }),
    ...(extra.ossTools === undefined ? {} : { ossTools: extra.ossTools }),
  }).map((item) => item.node.name);

const listsRootChildren = (): void => {
  const rows = flattenVisible({
    root: treeOf([row("b.ts"), row("a.ts")]),
    open: new Set(),
    filter: "all",
    query: "",
  });
  expect(rows.map((item) => item.node.name)).toEqual(["a.ts", "b.ts"]);
  expect(rows[0]).toMatchObject({ level: 1, setsize: 2, posinset: 1 });
  expect(rows[1]).toMatchObject({ level: 1, setsize: 2, posinset: 2 });
};

const hidesClosedFolders = (): void => {
  const root = treeOf([row("src/a.ts"), row("top.ts")]);
  const closed = flattenVisible({ root, open: new Set(), filter: "all", query: "" });
  expect(closed.map((item) => item.node.path)).toEqual(["src", "top.ts"]);
  const open = flattenVisible({ root, open: new Set(["src"]), filter: "all", query: "" });
  expect(open.map((item) => item.node.path)).toEqual(["src", "src/a.ts", "top.ts"]);
  expect(open[1]).toMatchObject({ level: 2, setsize: 1, posinset: 1 });
};

const capsChildren = (): void => {
  const files = Array.from({ length: 450 }, (_, index) => row(`dir/f${String(index)}.ts`));
  const root = treeOf(files);
  const rows = flattenVisible({ root, open: new Set(["dir"]), filter: "all", query: "" });
  // dir row + 200 file rows + the "show next" row.
  expect(rows).toHaveLength(202);
  const more = rows[rows.length - 1];
  expect(more?.more).toEqual({ shown: 200, total: 450 });
  expect(more?.level).toBe(2);
};

const usesDefaultLimit = (): void => {
  expect(CHILD_LIMIT).toBe(200);
};

const revealsNextChunk = (): void => {
  const files = Array.from({ length: 250 }, (_, index) => row(`dir/f${String(index)}.ts`));
  const root = treeOf(files);
  const rows = flattenVisible({
    root,
    open: new Set(["dir"]),
    filter: "all",
    query: "",
    shown: { dir: 200 },
  });
  // Shown explicitly at the cap still leaves a remainder row;
  // past the cap the remainder disappears.
  expect(rows[rows.length - 1]?.more).toEqual({ shown: 200, total: 250 });
  const rest = flattenVisible({
    root,
    open: new Set(["dir"]),
    filter: "all",
    query: "",
    shown: { dir: 400 },
  });
  expect(rest).toHaveLength(251);
  expect(rest[rest.length - 1]?.more).toBeUndefined();
};

const filtersKinds = (): void => {
  const root = treeOf(
    [
      row("clean.ts", "clean"),
      row("skip.ts", "skipped"),
      row("bad.ts", "flagged"),
      row("broken.ts", "error"),
    ],
    [{ paths: ["bad.ts"], severity: "low" }],
  );
  expect(namesOf(root, "problems").toSorted()).toEqual(["bad.ts", "broken.ts"]);
  expect(namesOf(root, "errors")).toEqual(["broken.ts"]);
  expect(namesOf(root, "skipped")).toEqual(["skip.ts"]);
};

const TOOL_ROWS = [
  {
    path: "agw-bad.ts",
    verdict: "error",
    errorCode: "agw-auth",
    streams: { agw: "error" },
  },
  {
    path: "pi-bad.ts",
    verdict: "error",
    errorCode: "pi-timeout",
    streams: { pi: "error" },
  },
  {
    path: "ok.ts",
    verdict: "clean",
    streams: { agw: "checked", pi: "checked", oss: "checked" },
  },
];

const filtersByTool = (): void => {
  const root = buildFileTree(toTreeEntries(TOOL_ROWS, []));
  expect(namesOf(root, "failed-tool", { failedTool: null }).toSorted()).toEqual([
    "agw-bad.ts",
    "pi-bad.ts",
  ]);
  expect(namesOf(root, "failed-tool", { failedTool: "agw" })).toEqual(["agw-bad.ts"]);
  expect(namesOf(root, "failed-tool", { failedTool: "pi" })).toEqual(["pi-bad.ts"]);
  expect(namesOf(root, "failed-tool", { failedTool: "gitleaks" })).toEqual([]);
};

const keepsAncestors = (): void => {
  const root = treeOf([row("src/deep/bad.ts", "error"), row("src/ok.ts", "clean")]);
  const closed = flattenVisible({ root, open: new Set(), filter: "errors", query: "" });
  expect(closed.map((item) => item.node.path)).toEqual(["src"]);
  const open = flattenVisible({
    root,
    open: new Set(["src", "src/deep"]),
    filter: "errors",
    query: "",
  });
  expect(open.map((item) => item.node.path)).toEqual(["src", "src/deep", "src/deep/bad.ts"]);
};

const matchesQuery = (): void => {
  const root = treeOf([row("src/CliRunner.ts"), row("src/other.ts")]);
  const rows = flattenVisible({ root, open: new Set(), filter: "all", query: "ClIr" });
  expect(rows.map((item) => item.node.path)).toEqual(["src", "src/CliRunner.ts"]);
};

const ignoresUnselectedSubtools = (): void => {
  const root = buildFileTree(
    toTreeEntries([{ path: "oss-bad.ts", verdict: "error", streams: { oss: "error" } }], []),
  );
  expect(namesOf(root, "failed-tool", { failedTool: "gitleaks", ossTools: ["gitleaks"] })).toEqual([
    "oss-bad.ts",
  ]);
  expect(namesOf(root, "failed-tool", { failedTool: "fio", ossTools: ["gitleaks"] })).toEqual([]);
};

const collectsProblemPaths = (): void => {
  const root = treeOf(
    [
      row("a/bad.ts", "error"),
      row("b/high.ts", "flagged"),
      row("c/med.ts", "flagged"),
      row("d/ok.ts", "clean"),
    ],
    [
      { paths: ["b/high.ts"], severity: "high" },
      { paths: ["c/med.ts"], severity: "medium" },
    ],
  );
  expect([...problemPaths(root)].toSorted()).toEqual(["a", "b"]);
};

describe("flattenVisible", () => {
  it("lists root children with level, setsize and posinset", listsRootChildren);
  it("hides children of closed folders and shows them when open", hidesClosedFolders);
  it("caps children at 200 with a show-next row", capsChildren);
  it("uses the default limit from one constant", usesDefaultLimit);
  it("reveals the next chunk through the shown override", revealsNextChunk);
  it("filters problems, errors and skipped files", filtersKinds);
  it("filters files by failed tool", filtersByTool);
  it("keeps matching ancestors for filtered files", keepsAncestors);
  it("matches the query case-insensitively and auto-expands", matchesQuery);
  it("ignores unselected oss subtools in the failed-tool filter", ignoresUnselectedSubtools);
});

describe("problemPaths", () => {
  it("collects ancestors of error and high nodes only", collectsProblemPaths);
});

it("filters the exact raw folder instead of its displayed namesake", () => {
  const prefix = ".git/[bytes:636166e9]";
  const invalid = ".git/[bytes:636166e92f612e7473]";
  const literal = "caf\\xE9/b.ts";
  const root = treeOf([row(literal, "error"), row(invalid, "error")]);
  const rows = flattenVisible({
    root,
    open: new Set(),
    filter: "errors",
    query: "caf\\xE9",
    folder: prefix,
  });
  expect(rows.map((item) => item.node.path)).toEqual([prefix, invalid]);
  const other = flattenVisible({
    root,
    open: new Set(),
    filter: "errors",
    query: "caf\\xE9",
    folder: "caf\\xE9",
  });
  expect(other.map((item) => item.node.path)).toEqual(["caf\\xE9", literal]);
});

it("keeps ordinary search a substring even when it names a real folder", () => {
  const root = treeOf([row("src/a.ts"), row("docs/src-helper.ts")]);
  const rows = flattenVisible({ root, open: new Set(), filter: "all", query: "src" });
  expect(rows.filter(({ node }) => node.isFile).map(({ node }) => node.path)).toEqual([
    "docs/src-helper.ts",
    "src/a.ts",
  ]);
});

it("falls back to the readable query when a saved folder no longer exists", () => {
  const root = treeOf([row("src/a.ts"), row("docs/src-helper.ts")]);
  const rows = flattenVisible({
    root,
    open: new Set(),
    filter: "all",
    query: "src",
    folder: "gone",
  });
  expect(rows.filter(({ node }) => node.isFile).map(({ node }) => node.path)).toEqual([
    "docs/src-helper.ts",
    "src/a.ts",
  ]);
});
