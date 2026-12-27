import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { readFileItem } from "../file-source/file-source.adapter.js";
import {
  execFileAsync,
  FIXTURE_GIT_ENV,
  fixtureGit,
  GIT_BIN,
  makeRepo,
  REAL_GIT_TIMEOUT_MS,
  writeRepoFile,
} from "./git-discovery.adapter.fixture.js";
import type { ExecFileFn } from "./git-discovery.adapter.js";
import { GitDiscoveryError, listTrackedFiles, worktreeStatus } from "./git-discovery.adapter.js";
import { nodeExecFile } from "./git-exec.js";

const REPO_ROOT = "/repo";

const sha = (seed: string): string => seed.repeat(40).slice(0, 40);

/** A `git ls-files -s -z` record: "<mode> <sha> <stage>\t<path>\0". */
const record = (
  ...parts: readonly [mode: string, hash: string, stage: number, path: string]
): string => `${parts[0]} ${parts[1]} ${String(parts[2])}\t${parts[3]}`;

const execReturning = (stdout: string): ExecFileFn =>
  vi.fn<ExecFileFn>().mockResolvedValue({ stdout, stderr: "" });

const execFailing = (error: unknown): ExecFileFn => vi.fn<ExecFileFn>().mockRejectedValue(error);

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((error: unknown) => error);

describe("listTrackedFiles", () => {
  it("runs `git ls-files -s -z` via args array with the repo as cwd — no shell", async () => {
    const exec = execReturning("");
    await listTrackedFiles(REPO_ROOT, exec);
    expect(exec).toHaveBeenCalledWith(
      "git",
      ["--no-optional-locks", "-c", "core.fsmonitor=false", "ls-files", "-s", "-z"],
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
  });
});

describe("listTrackedFiles (part 2)", () => {
  it("parses records into entries with octal modes and absolute paths", async () => {
    const stdout = `${record("100644", sha("a"), 0, "src/a.ts")}\0${record(
      "100755",
      sha("b"),
      0,
      "scripts/run.sh",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries).toEqual([
      {
        path: "src/a.ts",
        absPath: resolve(REPO_ROOT, "src/a.ts"),
        mode: 0o10_0644,
      },
      {
        path: "scripts/run.sh",
        absPath: resolve(REPO_ROOT, "scripts/run.sh"),
        mode: 0o10_0755,
      },
    ]);
  });
});

describe("listTrackedFiles (part 3)", () => {
  it("keeps symlink (120000) and gitlink (160000) entries for caller-side skip verdicts", async () => {
    const stdout = `${record("120000", sha("c"), 0, "link.env")}\0${record(
      "160000",
      sha("d"),
      0,
      "vendor/sub",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.mode)).toEqual([0o12_0000, 0o16_0000]);
  });
});

describe("listTrackedFiles (part 4)", () => {
  it("preserves verbatim paths under -z: spaces, cyrillic, embedded tab", async () => {
    const stdout = `${record(
      "100644",
      sha("e"),
      0,
      "dir/my file.ts",
    )}\0${record("100644", sha("f"), 0, "docs/файл.md")}\0${record(
      "100644",
      sha("0"),
      0,
      "odd\tname.ts",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.path)).toEqual([
      "dir/my file.ts",
      "docs/файл.md",
      "odd\tname.ts",
    ]);
  });
});

describe("listTrackedFiles (part 5)", () => {
  it("collapses unmerged stages 1-3 of the same path into one entry", async () => {
    const stdout = `${record("100644", sha("1"), 1, "conflict.ts")}\0${record(
      "100644",
      sha("2"),
      2,
      "conflict.ts",
    )}\0${record("100644", sha("3"), 3, "conflict.ts")}\0${record(
      "100644",
      sha("4"),
      0,
      "clean.ts",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.path)).toEqual(["conflict.ts", "clean.ts"]);
  });
});

describe("listTrackedFiles (part 6)", () => {
  it("keeps a regular stage mode when stage 1 is a symlink or gitlink", async () => {
    const stdout = [
      record("120000", sha("1"), 1, "a.ts"),
      record("100644", sha("2"), 2, "a.ts"),
      record("160000", sha("1"), 1, "b.ts"),
      record("100755", sha("3"), 3, "b.ts"),
      record("120000", sha("1"), 1, "c.ts"),
      record("160000", sha("2"), 2, "c.ts"),
    ]
      .map((rec) => `${rec}\0`)
      .join("");
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => [entry.path, entry.mode])).toEqual([
      ["a.ts", 0o10_0644],
      ["b.ts", 0o10_0755],
      ["c.ts", 0o12_0000],
    ]);
  });
  it("returns an empty list for a repo with no tracked files", async () => {
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(""));
    expect(entries).toEqual([]);
  });
});

describe("listTrackedFiles (part 7)", () => {
  it("throws GitDiscoveryError 'git-not-found' when git cannot be spawned", async () => {
    const spawnError = Object.assign(new Error("spawn git ENOENT"), {
      code: "ENOENT",
    });
    const error = await errorOf(listTrackedFiles(REPO_ROOT, execFailing(spawnError)));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-not-found");
    expect((error as GitDiscoveryError).constructor.name).toBe("GitDiscoveryError");
  });
  it("throws 'not-a-git-repository' when stderr says so", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 128,
      stderr: "fatal: not a git repository (or any of the parent directories): .git",
    });
    const error = await errorOf(listTrackedFiles(REPO_ROOT, execFailing(gitError)));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("not-a-git-repository");
  });
  it("throws 'git-ls-files-failed' on other non-zero exits", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 1,
      stderr: "fatal: some other git problem",
    });
    const error = await errorOf(listTrackedFiles(REPO_ROOT, execFailing(gitError)));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
  });
});

describe("listTrackedFiles (part 8)", () => {
  it("reports a real maxBuffer overflow as output overflow, not a timeout", async () => {
    // A real child: Node rejects with ERR_CHILD_PROCESS_STDIO_MAXBUFFER, not
    // the ENOBUFS a synthetic error shape would suggest.
    const overflowing: ExecFileFn = (_file, _args, options) =>
      nodeExecFile(process.execPath, ["-e", 'process.stdout.write("x".repeat(4096))'], {
        ...options,
        cwd: tmpdir(),
        maxBuffer: 64,
      });
    const error = await errorOf(listTrackedFiles(REPO_ROOT, overflowing));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
    expect((error as GitDiscoveryError).message).toContain("output exceeded");
  });
  it("reports a killed-by-timeout exec as a timeout", async () => {
    const timeoutKill = Object.assign(new Error("git timed out"), {
      killed: true,
      signal: "SIGTERM",
      stderr: "",
    });
    const error = await errorOf(listTrackedFiles(REPO_ROOT, execFailing(timeoutKill)));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
    expect((error as GitDiscoveryError).message).toContain("timed out");
  });
});

describe("listTrackedFiles (part 9)", () => {
  it("throws 'git-output-unparseable' on a malformed record", async () => {
    const stdout = "not-a-ls-files-record\0";
    const error = await errorOf(listTrackedFiles(REPO_ROOT, execReturning(stdout)));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-output-unparseable");
  });
});

interface RoutingOutputs {
  readonly index: string;
  readonly status: string;
  readonly config?: string;
}

const routeOutput = (args: readonly string[], outputs: RoutingOutputs): string => {
  if (args.includes("--show-prefix")) return "";
  if (args.includes("--porcelain=v1")) return outputs.status;
  if (args.includes("config")) return outputs.config ?? "";
  return outputs.index;
};

/** Routes canned output by subcommand: ls-files → index, status → status. */
const execRouting = (index: string, status: string, config = ""): ExecFileFn =>
  vi
    .fn<ExecFileFn>()
    .mockImplementation((_file, args) =>
      Promise.resolve({ stdout: routeOutput(args, { index, status, config }), stderr: "" }),
    );

const GIT_GLOBAL = ["--no-optional-locks", "-c", "core.fsmonitor=false"] as const;

const worktreeCalls: readonly (readonly [number, readonly string[]])[] = [
  [1, [...GIT_GLOBAL, "ls-files", "-z"]],
  [2, [...GIT_GLOBAL, "config", "--list", "--null", "--name-only"]],
  [
    3,
    [
      ...GIT_GLOBAL,
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=no",
      "--ignore-submodules=all",
    ],
  ],
];

const runsPlumbingArgsTest = async (): Promise<void> => {
  const exec = execRouting("", "");
  await worktreeStatus(REPO_ROOT, [], exec);
  worktreeCalls.forEach(([nth, args]) => {
    expect(exec).toHaveBeenNthCalledWith(
      nth,
      "git",
      args,
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
  });
};

describe("worktreeStatus porcelain parsing (mocked exec)", () => {
  it("runs ls-files -z and status --porcelain=v1 -z via args arrays", runsPlumbingArgsTest);
});

describe("worktreeStatus porcelain parsing (mocked exec) (part 2)", () => {
  it("blanks every filter driver the config defines before git status", async () => {
    const exec = execRouting(
      "",
      "",
      "core.bare\0filter.lfs.clean\0filter.a.b.process\0filter.lfs.required\0",
    );
    await worktreeStatus(REPO_ROOT, [], exec);
    const statusArgs = vi.mocked(exec).mock.calls[2]?.[1] ?? [];
    ["lfs", "a.b"].forEach((name) => {
      ["clean", "smudge", "process"].forEach((key) => {
        expect(statusArgs).toContain(`filter.${name}.${key}=`);
      });
      expect(statusArgs).toContain(`filter.${name}.required=false`);
    });
    expect(statusArgs.indexOf("status")).toBeGreaterThan(statusArgs.indexOf("filter.a.b.process="));
  });
  it("consumes the second NUL field of a rename record", async () => {
    const exec = execRouting("renamed.ts\0keep.ts\0", "R  renamed.ts\0old.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["old.ts", "keep.ts"], exec);
    expect(status).toEqual({
      filesAdded: ["renamed.ts"],
      filesRemoved: ["old.ts"],
      filesModified: [],
    });
  });
});

describe("worktreeStatus porcelain parsing (mocked exec) (part 3)", () => {
  it("flags a ` D` record as removed even though the path is still indexed", async () => {
    const exec = execRouting("gone.ts\0keep.ts\0", " D gone.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["gone.ts", "keep.ts"], exec);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["gone.ts"],
      filesModified: [],
    });
  });
  it("keeps a staged-modified path out of added when it is in the stored set", async () => {
    const exec = execRouting("a.ts\0", "M  a.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["a.ts"], exec);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: ["a.ts"],
    });
  });
  it("does not double-report a post-baseline path as modified", async () => {
    // Added after the scan, then edited in the worktree: `AM` record.
    const exec = execRouting("new.ts\0", "AM new.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["a.ts"], exec);
    expect(status).toEqual({
      filesAdded: ["new.ts"],
      filesRemoved: ["a.ts"],
      filesModified: [],
    });
  });
});

describe("worktreeStatus porcelain parsing (mocked exec) (part 4)", () => {
  it("throws 'git-output-unparseable' on a malformed status record", async () => {
    const exec = execRouting("a.ts\0", "garbage-without-xy-prefix\0");
    const error = await errorOf(worktreeStatus(REPO_ROOT, ["a.ts"], exec));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-output-unparseable");
  });
  it("maps a status failure to 'git-status-failed'", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 1,
      stderr: "fatal: status blew up",
    });
    const exec = vi
      .fn<ExecFileFn>()
      .mockImplementation((_file, args) =>
        args.includes("--porcelain=v1")
          ? Promise.reject(gitError)
          : Promise.resolve({ stdout: "a.ts\0", stderr: "" }),
      );
    const error = await errorOf(worktreeStatus(REPO_ROOT, ["a.ts"], exec));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-status-failed");
  });
});

const hashRepoFile = async (dir: string, file: string): Promise<string> =>
  (await fixtureGit(dir, ["hash-object", "-w", file])).trim();

const unmergedSymlinkTest = async (): Promise<void> => {
  const dir = await makeRepo({ "keep.ts": "k\n" });
  const text = "regular-content\n";
  writeRepoFile(dir, "conflict.txt", text);
  const regular = await hashRepoFile(dir, "conflict.txt");
  writeRepoFile(dir, "link-target", "outside-target");
  const linkBlob = await hashRepoFile(dir, "link-target");
  const index = [
    `120000 ${linkBlob} 1\tconflict.txt`,
    `100644 ${regular} 2\tconflict.txt`,
    `100644 ${regular} 3\tconflict.txt`,
    "",
  ].join("\n");
  const child = execFileAsync(GIT_BIN, ["update-index", "--index-info"], {
    cwd: dir,
    env: FIXTURE_GIT_ENV,
  });
  child.child.stdin?.end(index);
  await child;

  const entries = await listTrackedFiles(dir);
  const found = entries.find((entry) => entry.path === "conflict.txt");
  expect(found?.mode).toBe(0o10_0644);
  if (found === undefined) throw new Error("conflict.txt not listed");
  const result = await readFileItem(found, {
    maxFileBytes: 1024,
    rootDir: dir,
  });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.item.text).toBe(text);
};

describe("symlink-vs-regular unmerged stages (real git)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it(
    "reads the regular file when stage 1 is a symlink and stages 2-3 are regular",
    unmergedSymlinkTest,
  );
});

it("keeps distinct non-UTF-8 paths and refuses a lossy read", async () => {
  const raw = Buffer.from(
    [255, 254]
      .map((byte) => `${record("100644", sha("a"), 0, String.fromCharCode(byte))}\0`)
      .join(""),
    "latin1",
  );
  const extended = Buffer.concat([
    raw,
    Buffer.from(`${record("100644", sha("a"), 0, "[bytes:ff]")}\0`),
  ]);
  const entries = await listTrackedFiles(REPO_ROOT, () =>
    Promise.resolve({ stdout: extended.toString(), raw: extended, stderr: "" }),
  );
  expect(entries.map((item) => item.path)).toEqual([
    ".git/[bytes:ff]",
    ".git/[bytes:fe]",
    "[bytes:ff]",
  ]);
  const first = entries[0];
  if (!first) throw new Error("missing entry");
  expect(await readFileItem(first, { maxFileBytes: 1024, rootDir: REPO_ROOT })).toMatchObject({
    ok: false,
    error: { code: "file-path-encoding" },
  });
});
