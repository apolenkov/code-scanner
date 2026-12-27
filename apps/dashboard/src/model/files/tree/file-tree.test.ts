import { describe, expect, it } from "vitest";

import { buildFileTree, toTreeEntries } from "./file-tree.js";

const testCase1 = (): void => {
  const entries = toTreeEntries(
    [file({ path: "src/a.ts", verdict: "flagged" })],
    [finding(["src/a.ts"], "high"), finding(["src/a.ts"], "high"), finding(["src/a.ts"], "low")],
  );
  expect(entries).toEqual([
    {
      path: "src/a.ts",
      findings: 3,
      hasError: false,
      severity: { high: 2, medium: 0, low: 1 },
      skipped: false,
      errorStream: undefined,
      streams: {},
    },
  ]);
};

const testCase2 = (): void => {
  const entries = toTreeEntries(
    [file({ path: "a.ts", verdict: "flagged" }), file({ path: "b.ts", verdict: "clean" })],
    [finding(["a.ts", "b.ts"], "medium")],
  );
  expect(entries[0]?.severity).toEqual({ high: 0, medium: 1, low: 0 });
  expect(entries[0]?.findings).toBe(1);
  expect(entries[1]?.severity).toEqual({ high: 0, medium: 1, low: 0 });
};

const testCase3 = (): void => {
  const entries = toTreeEntries(
    [
      file({ path: "skip.ts", verdict: "skipped", skipReason: "binary" }),
      file({
        path: "broken.ts",
        verdict: "error",
        errorCode: "timeout",
        streams: { oss: "checked", pi: "error" },
      }),
    ],
    [],
  );
  expect(entries[0]?.skipped).toBe(true);
  expect(entries[0]?.hasError).toBe(false);
  expect(entries[1]?.hasError).toBe(true);
  expect(entries[1]?.errorStream).toBe("pi");
  expect(entries[1]?.streams).toEqual({ oss: "checked", pi: "error" });
};

const testCase4 = (): void => {
  const root = buildFileTree(
    toTreeEntries(
      [
        file({
          path: "src/broken.ts",
          verdict: "error",
          errorCode: "agw-auth",
          streams: { agw: "error", oss: "checked" },
        }),
      ],
      [],
    ),
  );
  const leaf = root.children[0]?.children[0];
  expect(leaf?.isFile).toBe(true);
  expect(leaf?.streams).toEqual({ agw: "error", oss: "checked" });
  expect(leaf?.errorCode).toBe("agw-auth");
};

const testCase5 = (): void => {
  const root = buildFileTree([]);
  expect(root.children).toEqual([]);
  expect(root.findings).toBe(0);
  expect(root.errors).toBe(0);
  expect(root.files).toBe(0);
  expect(root.worst).toBe("clean");
};

const testCase6 = (): void => {
  const root = buildFileTree(
    toTreeEntries(
      [
        file({ path: "src/a.ts", verdict: "flagged" }),
        file({ path: "src/broken.ts", verdict: "error", streams: {} }),
        file({ path: "src/skip.ts", verdict: "skipped" }),
        file({ path: "src/ok.ts", verdict: "clean" }),
      ],
      [
        finding(["src/a.ts"], "high"),
        finding(["src/a.ts"], "low"),
        finding(["src/broken.ts"], "medium"),
      ],
    ),
  );
  const src = root.children.find((node) => node.path === "src");
  expect(src?.bySeverity).toEqual({ high: 1, medium: 1, low: 1 });
  expect(src?.findings).toBe(3);
  expect(src?.errors).toBe(1);
  expect(src?.skipped).toBe(1);
  expect(src?.clean).toBe(1);
  expect(src?.files).toBe(4);
  expect(src?.checked).toBe(2);
  expect(src?.worst).toBe("error");
  expect(root.worst).toBe("error");
  expect(root.checked).toBe(2);
};

const testCase7 = (): void => {
  const root = buildFileTree(toTreeEntries([file({ path: "apps/cli/src/a.ts" })], []));
  expect(root.children.map((node) => node.name)).toEqual(["apps/cli/src"]);
  const chain = root.children[0];
  expect(chain?.path).toBe("apps/cli/src");
  expect(chain?.children.map((node) => node.name)).toEqual(["a.ts"]);
};

const testCase8 = (): void => {
  const root = buildFileTree(
    toTreeEntries(
      [file({ path: "a/b/one.ts" }), file({ path: "a/b/two.ts" }), file({ path: "a/single.ts" })],
      [],
    ),
  );
  // "a" branches (b + single.ts) so it survives uncompressed; "a/b"
  // holds two files so it survives as well.
  expect(root.children.map((node) => node.name)).toEqual(["a"]);
  const a = root.children[0];
  expect(a?.children.map((node) => node.name).sort()).toEqual(["b", "single.ts"]);
};

const testCase9 = (): void => {
  const root = buildFileTree(
    toTreeEntries(
      [
        file({ path: "z-clean.ts", verdict: "clean" }),
        file({ path: "a-skip.ts", verdict: "skipped" }),
        file({ path: "m-low.ts", verdict: "flagged" }),
        file({ path: "b-high.ts", verdict: "flagged" }),
        file({ path: "c-broken.ts", verdict: "error" }),
        file({ path: "d-med.ts", verdict: "flagged" }),
        file({ path: "a-clean.ts", verdict: "clean" }),
      ],
      [
        finding(["m-low.ts"], "low"),
        finding(["b-high.ts"], "high"),
        finding(["d-med.ts"], "medium"),
      ],
    ),
  );
  expect(root.children.map((node) => node.name)).toEqual([
    "c-broken.ts",
    "b-high.ts",
    "d-med.ts",
    "m-low.ts",
    "a-clean.ts",
    "z-clean.ts",
    "a-skip.ts",
  ]);
};

const testCase10 = (): void => {
  const root = buildFileTree(
    toTreeEntries(
      [file({ path: "ok.ts", verdict: "clean" }), file({ path: "out.ts", verdict: "skipped" })],
      [],
    ),
  );
  const byName = new Map(root.children.map((node) => [node.name, node]));
  expect(byName.get("ok.ts")?.worst).toBe("clean");
  expect(byName.get("ok.ts")?.clean).toBe(1);
  expect(byName.get("out.ts")?.worst).toBe("skipped");
  expect(byName.get("out.ts")?.checked).toBe(0);
};

const testCase11 = (): void => {
  const names = ["constructor", "toString", "valueOf", "__proto__"];
  names.forEach((name) => {
    const folderRoot = buildFileTree(
      toTreeEntries([file({ path: `${name}/x.ts` }), file({ path: "ok.ts" })], []),
    );
    const folder = folderRoot.children.find((node) => node.name === name);
    expect(folder?.children.find((node) => node.name === "x.ts")).toBeDefined();
    const fileRoot = buildFileTree(
      toTreeEntries([file({ path: name }), file({ path: "ok.ts" })], []),
    );
    expect(fileRoot.children.find((node) => node.name === name)?.isFile).toBe(true);
  });
};

const file = (overrides: {
  readonly path: string;
  readonly verdict?: string;
  readonly skipReason?: string;
  readonly streams?: Readonly<Record<string, string>>;
  readonly errorCode?: string;
}) => ({
  verdict: "clean",
  streams: {},
  ...overrides,
});

const finding = (paths: readonly string[], severity: string) => ({
  paths,
  severity,
});

describe("toTreeEntries", () => {
  it("counts severity per path from catalog findings", testCase1);

  it("attributes a multi-path finding to every named path", testCase2);

  it("maps verdict, skipReason, streams and the error stream", testCase3);
});

describe("buildFileTree", () => {
  it("carries per-tool states and the error code on file nodes", testCase4);

  it("returns an empty root for no files", testCase5);

  it("rolls severity, errors, skipped, clean and checked up in one pass", testCase6);

  it("compresses single-folder chains into one a/b/c node", testCase7);

  it("stops compression at branches and files", testCase8);

  it("sorts problems first (error, high, medium, low) then clean, skipped, name", testCase9);

  it("marks an untouched heuristic on clean and skipped leaves", testCase10);

  it("builds folders and files named like Object.prototype members", testCase11);
});

it("places byte names in their real folder without merging a literal escape", () => {
  const key = ".git/[bytes:7372632f636166e92e7473]";
  const literal = "src/caf\\xE9.ts";
  const tree = buildFileTree(
    toTreeEntries(
      [key, literal].map((path) => file({ path, verdict: "error" })),
      [],
    ),
  );
  expect(tree.children).toHaveLength(1);
  expect(tree.children[0]?.name).toBe("src");
  expect(tree.children[0]?.children).toContainEqual(
    expect.objectContaining({ path: key, name: "caf\\xE9.ts" }),
  );
  expect(tree.children[0]?.children).toHaveLength(2);
});

it("keeps raw folder identities when escaped byte labels collide with literal names", () => {
  const prefix = ".git/[bytes:7372632f636166e9]";
  const invalid = ".git/[bytes:7372632f636166e92f612e7473]";
  const literal = "src/caf\\xE9";
  const tree = buildFileTree(
    toTreeEntries(
      [file({ path: literal, verdict: "clean" }), file({ path: invalid, verdict: "error" })],
      [],
    ),
  );
  const children = tree.children[0]?.children;
  expect(children).toHaveLength(2);
  const folder = children?.find((node) => node.path === prefix);
  expect(folder).toMatchObject({ name: "caf\\xE9", isFile: false, files: 1, checked: 0 });
  expect(folder?.children).toEqual([expect.objectContaining({ path: invalid, isFile: true })]);
  const regular = children?.find((node) => node.path === literal);
  expect(regular).toMatchObject({ isFile: true, files: 1, checked: 1, children: [] });
});
