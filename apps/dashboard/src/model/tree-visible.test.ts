import { describe, expect, it } from "vitest";

import { buildFileTree, toTreeEntries } from "./file-tree.js";
import { CHILD_LIMIT, flattenVisible, problemPaths } from "./tree-visible.js";

const row = (path: string, verdict = "clean") => ({ path, verdict });

const treeOf = (
  files: readonly { readonly path: string; readonly verdict: string }[],
  findings: readonly {
    readonly paths: readonly string[];
    readonly severity: string;
  }[] = [],
) => buildFileTree(toTreeEntries(files, findings));

describe("flattenVisible", () => {
  it("lists root children with level, setsize and posinset", () => {
    const rows = flattenVisible(
      treeOf([row("b.ts"), row("a.ts")]),
      new Set(),
      "all",
      "",
    );
    expect(rows.map((item) => item.node.name)).toEqual(["a.ts", "b.ts"]);
    expect(rows[0]).toMatchObject({ level: 1, setsize: 2, posinset: 1 });
    expect(rows[1]).toMatchObject({ level: 1, setsize: 2, posinset: 2 });
  });

  it("hides children of closed folders and shows them when open", () => {
    const root = treeOf([row("src/a.ts"), row("top.ts")]);
    const closed = flattenVisible(root, new Set(), "all", "");
    expect(closed.map((item) => item.node.path)).toEqual(["src", "top.ts"]);
    const open = flattenVisible(root, new Set(["src"]), "all", "");
    expect(open.map((item) => item.node.path)).toEqual([
      "src",
      "src/a.ts",
      "top.ts",
    ]);
    expect(open[1]).toMatchObject({ level: 2, setsize: 1, posinset: 1 });
  });

  it("caps children at 200 with a show-next row", () => {
    const files = Array.from({ length: 450 }, (_, index) =>
      row(`dir/f${index}.ts`),
    );
    const root = treeOf(files);
    const rows = flattenVisible(root, new Set(["dir"]), "all", "");
    // dir row + 200 file rows + the "show next" row.
    expect(rows).toHaveLength(202);
    const more = rows[rows.length - 1];
    expect(more?.more).toEqual({ shown: 200, total: 450 });
    expect(more?.level).toBe(2);
  });

  it("uses the default limit from one constant", () => {
    expect(CHILD_LIMIT).toBe(200);
  });

  it("reveals the next chunk through the shown override", () => {
    const files = Array.from({ length: 250 }, (_, index) =>
      row(`dir/f${index}.ts`),
    );
    const root = treeOf(files);
    const rows = flattenVisible(root, new Set(["dir"]), "all", "", {
      dir: 200,
    });
    // Shown explicitly at the cap still leaves a remainder row;
    // past the cap the remainder disappears.
    expect(rows[rows.length - 1]?.more).toEqual({ shown: 200, total: 250 });
    const rest = flattenVisible(root, new Set(["dir"]), "all", "", {
      dir: 400,
    });
    expect(rest).toHaveLength(251);
    expect(rest[rest.length - 1]?.more).toBeUndefined();
  });

  it("filters problems, errors and skipped files", () => {
    const root = treeOf(
      [
        row("clean.ts", "clean"),
        row("skip.ts", "skipped"),
        row("bad.ts", "flagged"),
        row("broken.ts", "error"),
      ],
      [{ paths: ["bad.ts"], severity: "low" }],
    );
    const names = (filter: "problems" | "errors" | "skipped") =>
      flattenVisible(root, new Set(), filter, "").map((item) => item.node.name);
    expect(names("problems").sort()).toEqual(["bad.ts", "broken.ts"]);
    expect(names("errors")).toEqual(["broken.ts"]);
    expect(names("skipped")).toEqual(["skip.ts"]);
  });

  it("filters files by failed tool", () => {
    const root = buildFileTree(
      toTreeEntries(
        [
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
        ],
        [],
      ),
    );
    const names = (tool: "agw" | "pi" | "gitleaks" | null) =>
      flattenVisible(root, new Set(), "failed-tool", "", {}, tool).map(
        (item) => item.node.name,
      );
    expect(names(null).sort()).toEqual(["agw-bad.ts", "pi-bad.ts"]);
    expect(names("agw")).toEqual(["agw-bad.ts"]);
    expect(names("pi")).toEqual(["pi-bad.ts"]);
    expect(names("gitleaks")).toEqual([]);
  });

  it("keeps matching ancestors for filtered files", () => {
    const root = treeOf([
      row("src/deep/bad.ts", "error"),
      row("src/ok.ts", "clean"),
    ]);
    const closed = flattenVisible(root, new Set(), "errors", "");
    expect(closed.map((item) => item.node.path)).toEqual(["src"]);
    const open = flattenVisible(
      root,
      new Set(["src", "src/deep"]),
      "errors",
      "",
    );
    expect(open.map((item) => item.node.path)).toEqual([
      "src",
      "src/deep",
      "src/deep/bad.ts",
    ]);
  });

  it("matches the query case-insensitively and auto-expands", () => {
    const root = treeOf([row("src/CliRunner.ts"), row("src/other.ts")]);
    const rows = flattenVisible(root, new Set(), "all", "ClIr");
    expect(rows.map((item) => item.node.path)).toEqual([
      "src",
      "src/CliRunner.ts",
    ]);
  });

  it("ignores unselected oss subtools in the failed-tool filter", () => {
    const root = buildFileTree(
      toTreeEntries(
        [
          {
            path: "oss-bad.ts",
            verdict: "error",
            streams: { oss: "error" },
          },
        ],
        [],
      ),
    );
    const names = (tool: "gitleaks" | "fio") =>
      flattenVisible(root, new Set(), "failed-tool", "", {}, tool, [
        "gitleaks",
      ]).map((item) => item.node.name);
    expect(names("gitleaks")).toEqual(["oss-bad.ts"]);
    expect(names("fio")).toEqual([]);
  });
});

describe("problemPaths", () => {
  it("collects ancestors of error and high nodes only", () => {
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
    expect([...problemPaths(root)].sort()).toEqual(["a", "b"]);
  });
});
