import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import type { ExecFileOptions } from "./gitleaks-exec.js";
import { DEFAULT_TIMEOUT_MS } from "./gitleaks-exec.js";

const roots: string[] = [];
afterEach(() => {
  roots
    .splice(0)
    .forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-archive-"));
  roots.push(dir);
  return dir;
};

const writeRepoFile = (root: string, path: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), "fixture\n");
};

/** A source file plus an archive-looking one: the archive run needs both. */
const writeBasics = (root: string): void => {
  writeRepoFile(root, "src/a.ts");
  writeRepoFile(root, "data/b.zip");
};

const argValue = (args: readonly string[], flag: string): string | undefined =>
  args[args.indexOf(flag) + 1];

const reportPathOf = (args: readonly string[]): string =>
  argValue(args, "--report-path") ?? "";

const hasDepth = (args: readonly string[]): boolean =>
  args.includes("--max-archive-depth");

const entry = (File: string, RuleID = "aws-access-token") => ({
  RuleID,
  File,
  StartLine: 1,
  Match: "AKIASYNTHETIC",
});

const writeReport = (
  args: readonly string[],
  options: ExecFileOptions,
  files: readonly string[],
): void => {
  writeFileSync(
    reportPathOf(args),
    JSON.stringify(files.map((file) => entry(join(options.cwd, "repo", file)))),
  );
};

/** What execFile rejects with when its own timeout kills the child. */
const killedByTimeout = (): Error =>
  Object.assign(new Error("Command failed"), {
    killed: true,
    signal: "SIGKILL",
    code: null,
  });

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const base = (repo: string, exec: OssExecFileFn) => ({
  repoRoot: repo,
  configToml: "",
  trackedPaths: new Set(["src/a.ts", "data/b.zip", "docs/x.docx"]),
  exec,
  tmpDir: makeTmp(),
});

const OK_OUTPUT = { stdout: "", stderr: "" };

describe("gitleaks archive depth", () => {
  it("runs with --max-archive-depth 2 and the 60 s archive limit first", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const calls: { args: readonly string[]; timeout: number }[] = [];
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        calls.push({ args, timeout: options.timeout });
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(argValue(calls[0]?.args ?? [], "--max-archive-depth")).toBe("2");
    expect(calls[0]?.timeout).toBe(60_000);
    if (result.ok) expect(result.diagnostics).toBeUndefined();
  });

  it("maps a docx finding to the tracked path through the staged .zip name", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/x.docx");
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        expect(existsSync(join(options.cwd, "repo/docs/x.docx.zip"))).toBe(
          true,
        );
        writeReport(args, options, ["docs/x.docx.zip!word/document.xml"]);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()]).toEqual(["docs/x.docx"]);
    expect(result.byFile.get("docs/x.docx")?.[0]?.archiveMember).toBe(
      "word/document.xml",
    );
  });

  it("a decompression bomb: the archive run times out, the plain run keeps the coverage", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const calls: { args: readonly string[]; timeout: number }[] = [];
    const result = await runGitleaksScan({
      ...base(repo, async (_file, args, options) => {
        calls.push({ args, timeout: options.timeout });
        if (hasDepth(args)) {
          // The bomb hangs until execFile's own timeout kills the child.
          await sleep(options.timeout);
          throw killedByTimeout();
        }
        writeReport(args, options, ["src/a.ts"]);
        return OK_OUTPUT;
      }),
      archiveTimeoutMs: 20,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.timeout).toBe(20);
    expect(hasDepth(calls[1]?.args ?? [])).toBe(false);
    expect(calls[1]?.timeout).toBe(DEFAULT_TIMEOUT_MS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()]).toEqual(["src/a.ts"]);
    expect(result.diagnostics?.map((d) => d.code)).toEqual([
      "oss-gitleaks-incomplete",
    ]);
    expect(result.diagnostics?.[0]?.message).toContain(
      "archives were not opened",
    );
  });

  it("a partial report of the killed run never leaks into the plain run", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        if (hasDepth(args)) {
          writeReport(args, options, ["docs/x.docx.zip!word/document.xml"]);
          return Promise.reject(killedByTimeout());
        }
        expect(existsSync(reportPathOf(args))).toBe(false);
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(result.ok && result.byFile.size === 0).toBe(true);
  });

  it("any other failure of the archive run also falls back; a second failure is the exit error", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const calls: readonly string[][] = [];
    const result = await runGitleaksScan(
      base(repo, (_file, args) => {
        (calls as string[][]).push([...args]);
        return Promise.reject(new Error("exit 2"));
      }),
    );
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-exit" });
    expect(calls.map((args) => hasDepth(args))).toEqual([true, false]);
  });

  it("with no archive-looking staged name there is one plain run and no incomplete note", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/a.ts");
    writeRepoFile(repo, "blobs/x.bin");
    const calls: { args: readonly string[]; timeout: number }[] = [];
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        calls.push({ args, timeout: options.timeout });
        writeReport(args, options, ["src/a.ts"]);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(calls).toHaveLength(1);
    expect(hasDepth(calls[0]?.args ?? [])).toBe(false);
    expect(calls[0]?.timeout).toBe(DEFAULT_TIMEOUT_MS);
    expect(result.ok && result.diagnostics).toBeFalsy();
  });

  it("an output overflow of the archive run is not reported as a timeout", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        if (hasDepth(args)) {
          // execFile sets `killed` for this too, with its own error code.
          return Promise.reject(
            Object.assign(new Error("maxBuffer exceeded"), {
              killed: true,
              code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
            }),
          );
        }
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const message = result.diagnostics?.[0]?.message ?? "";
    expect(message).toContain("output exceeded the buffer");
    expect(message).not.toContain("exceeded 60 s");
  });

  it("runs the archive run under a fixed ulimit script and the plain run directly", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const calls: { file: string; args: readonly string[] }[] = [];
    await runGitleaksScan({
      ...base(repo, (file, args, options) => {
        calls.push({ file, args });
        if (hasDepth(args)) return Promise.reject(killedByTimeout());
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
      binaryPath: "/opt/with space/gitleaks",
      archiveFileLimitBlocks: 123,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.file).toBe("/bin/sh");
    expect(calls[0]?.args.slice(0, 5)).toEqual([
      "-c",
      'ulimit -f 123 && exec "$@"',
      "sh",
      "/opt/with space/gitleaks",
      "dir",
    ]);
    expect(calls[1]?.file).toBe("/opt/with space/gitleaks");
    expect(calls[1]?.args[0]).toBe("dir");
  });

  it("flags a nested archive over the size limit, keeps the result and does not rerun", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    let count = 0;
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        count += 1;
        writeReport(args, options, ["src/a.ts"]);
        // gitleaks logs the failed copy (EFBIG) and still exits 0.
        return Promise.resolve({
          stdout: "",
          stderr:
            "\u001B[90m7:48AM\u001B[0m \u001B[31mERR\u001B[0m could not copy archive file path=x.tar.gz!big.zip",
        });
      }),
    );
    expect(count).toBe(1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()]).toEqual(["src/a.ts"]);
    expect(result.diagnostics?.map((d) => d.code)).toEqual([
      "oss-gitleaks-incomplete",
    ]);
    expect(result.diagnostics?.[0]?.message).toContain("size limit");
    // The attacker-controlled archive name is not echoed.
    expect(result.diagnostics?.[0]?.message).not.toContain("big.zip");
  });

  it("a missing binary: the archive run (through sh) falls back, the plain run reports it", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const calls: boolean[] = [];
    const result = await runGitleaksScan(
      base(repo, (_file, args) => {
        calls.push(hasDepth(args));
        return Promise.reject(
          Object.assign(new Error("ENOENT"), { code: "ENOENT" }),
        );
      }),
    );
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-spawn" });
    expect(calls).toEqual([true, false]);
  });

  it("an ENOENT of /bin/sh is an ordinary archive-run failure, the plain run still works", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const result = await runGitleaksScan(
      base(repo, (file, args, options) => {
        if (file === "/bin/sh") {
          return Promise.reject(
            Object.assign(new Error("ENOENT"), { code: "ENOENT" }),
          );
        }
        writeReport(args, options, ["src/a.ts"]);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()]).toEqual(["src/a.ts"]);
    expect(result.diagnostics?.[0]?.message).toContain("archive scan failed");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "an invalid file size limit (%s) never reaches sh: the run falls back with a note",
    async (archiveFileLimitBlocks) => {
      const repo = makeTmp();
      writeBasics(repo);
      const files: string[] = [];
      const result = await runGitleaksScan({
        ...base(repo, (file, args, options) => {
          files.push(file);
          writeReport(args, options, []);
          return Promise.resolve(OK_OUTPUT);
        }),
        archiveFileLimitBlocks,
      });
      expect(files).not.toContain("/bin/sh");
      expect(result.ok && result.diagnostics?.[0]?.message).toContain(
        "archive scan failed",
      );
    },
  );

  it("any unknown ERR line is fail-safe incomplete with the neutral reason; WRN lines are not", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const run = async (stderr: string) =>
      runGitleaksScan(
        base(repo, (_file, args, options) => {
          writeReport(args, options, ["src/a.ts"]);
          return Promise.resolve({ stdout: "", stderr });
        }),
      );
    const unknown = await run("7:48AM ERR could not create tmp file path=x");
    expect(unknown.ok && unknown.diagnostics?.map((d) => d.message)).toEqual([
      "a nested archive could not be unpacked (size limit or read error)",
    ]);
    const warning = await run(
      "7:48AM WRN skipping archive: exceeds max archive depth path=x",
    );
    expect(warning.ok && warning.diagnostics?.map((d) => d.message)).toEqual([
      "archive deeper than 2 not scanned",
    ]);
    const quiet = await run("7:48AM INF scanned ~10 bytes in 1ms\n");
    expect(quiet.ok && quiet.diagnostics).toBeUndefined();
    // Text that merely contains the letters is not a log level.
    const lookalike = await run("7:48AM INF scanned file ERROR.txt");
    expect(lookalike.ok && lookalike.diagnostics).toBeUndefined();
  });

  it("an abort during the archive run is not retried", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const controller = new AbortController();
    let count = 0;
    const result = await runGitleaksScan({
      ...base(repo, () => {
        count += 1;
        controller.abort();
        return Promise.reject(killedByTimeout());
      }),
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-exit" });
    expect(count).toBe(1);
  });

  it("flags archives deeper than 2 as incomplete but keeps the result", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    let count = 0;
    const result = await runGitleaksScan(
      base(repo, (_file, args, options) => {
        count += 1;
        writeReport(args, options, ["src/a.ts"]);
        return Promise.resolve({
          stdout: "",
          stderr:
            "WRN skipping archive: exceeds max archive depth path=repo/deep.zip\n",
        });
      }),
    );
    expect(count).toBe(1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()]).toEqual(["src/a.ts"]);
    expect(result.diagnostics?.map((d) => d.code)).toEqual([
      "oss-gitleaks-incomplete",
    ]);
    expect(result.diagnostics?.[0]?.message).toContain("deeper than 2");
  });
});

describe("gitleaks unpack directory", () => {
  it("TMPDIR is a private dir outside the scan tree, the rest of the env stays allowlisted", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    let seen: ExecFileOptions | undefined;
    const tmpDir = makeTmp();
    const result = await runGitleaksScan({
      ...base(repo, (_file, args, options) => {
        seen = options;
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
      tmpDir,
    });
    expect(result.ok).toBe(true);
    const unpack = seen?.env.TMPDIR ?? "";
    expect(dirname(unpack).startsWith(realpathSync(tmpDir))).toBe(true);
    expect(unpack.startsWith(seen?.cwd ?? "?")).toBe(false);
    expect(
      Object.keys(seen?.env ?? {}).every((key) =>
        ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"].includes(key),
      ),
    ).toBe(true);
  });

  it("leftovers of a killed gitleaks go away with the private dir", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    const tmpDir = makeTmp();
    let unpack = "";
    await runGitleaksScan({
      ...base(repo, (_file, args, options) => {
        unpack = options.env.TMPDIR ?? "";
        mkdirSync(join(unpack, "gitleaks-archive-1"));
        writeFileSync(join(unpack, "gitleaks-archive-1", "inner.txt"), "x");
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
      tmpDir,
    });
    expect(unpack).not.toBe("");
    expect(existsSync(unpack)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it("clears the unpack leftovers of a killed archive run before the plain run", async () => {
    const repo = makeTmp();
    writeBasics(repo);
    let leftoverSeen = true;
    await runGitleaksScan(
      base(repo, (_file, args, options) => {
        const unpack = options.env.TMPDIR ?? "";
        if (hasDepth(args)) {
          mkdirSync(join(unpack, "gitleaks-archive-1"));
          return Promise.reject(killedByTimeout());
        }
        leftoverSeen = existsSync(join(unpack, "gitleaks-archive-1"));
        writeReport(args, options, []);
        return Promise.resolve(OK_OUTPUT);
      }),
    );
    expect(leftoverSeen).toBe(false);
  });
});
