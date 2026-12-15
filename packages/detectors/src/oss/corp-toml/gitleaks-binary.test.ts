import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { resolveGitleaksBinary } from "./gitleaks-binary.js";

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-bin-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const EXEC_MODE = 0o755;
const NON_EXEC_MODE = 0o644;

const fakeBin = (dir: string, bytes: string, name = "gitleaks"): string => {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  chmodSync(path, EXEC_MODE);
  return path;
};

const sha256Of = (text: string): string => createHash("sha256").update(text).digest("hex");

const resolvegitleaksbinary_t1 = (): void => {
  it("resolves a PATH hit to its realpath and the sha256 of its bytes", () => {
    const dir = makeTmp();
    const bin = fakeBin(dir, "gitleaks bytes v1\n");
    const result = resolveGitleaksBinary({ pathEnv: dir });
    expect(result).toEqual({
      path: realpathSync(bin),
      sha256: sha256Of("gitleaks bytes v1\n"),
    });
  });
};

const resolvegitleaksbinary_t2 = (): void => {
  it("same bytes at different paths give the same sha256", () => {
    const dirA = makeTmp();
    const dirB = makeTmp();
    fakeBin(dirA, "identical bytes");
    fakeBin(dirB, "identical bytes");
    const a = resolveGitleaksBinary({ pathEnv: dirA });
    const b = resolveGitleaksBinary({ pathEnv: dirB });
    expect(a?.sha256).toBe(b?.sha256);
    expect(a?.path).not.toBe(b?.path);
  });
};

const resolvegitleaksbinary_t3 = (): void => {
  it("different bytes give a different sha256", () => {
    const dirA = makeTmp();
    const dirB = makeTmp();
    fakeBin(dirA, "bytes A");
    fakeBin(dirB, "bytes B");
    expect(resolveGitleaksBinary({ pathEnv: dirA })?.sha256).not.toBe(
      resolveGitleaksBinary({ pathEnv: dirB })?.sha256,
    );
  });
};

const resolvegitleaksbinary_t4 = (): void => {
  it("the first executable PATH entry wins (exec lookup order)", () => {
    const dirA = makeTmp();
    const dirB = makeTmp();
    const binA = fakeBin(dirA, "A");
    fakeBin(dirB, "B");
    const result = resolveGitleaksBinary({
      pathEnv: [dirA, dirB].join(delimiter),
    });
    expect(result?.path).toBe(realpathSync(binA));
    expect(result?.sha256).toBe(sha256Of("A"));
  });
};

const resolvegitleaksbinary_t5 = (): void => {
  it("skips non-executable files and directories, like execvp", () => {
    const dirA = makeTmp();
    const dirB = makeTmp();
    // A plain file without the x bit is not spawnable — execvp skips it.
    writeFileSync(join(dirA, "gitleaks"), "not executable");
    chmodSync(join(dirA, "gitleaks"), NON_EXEC_MODE);
    // A directory entry named gitleaks is not a file — skipped too.
    mkdirSync(join(dirB, "gitleaks"));
    const dirC = makeTmp();
    const binC = fakeBin(dirC, "real binary");
    const result = resolveGitleaksBinary({
      pathEnv: [dirA, dirB, dirC].join(delimiter),
    });
    expect(result?.path).toBe(realpathSync(binC));
  });
};

const resolvegitleaksbinary_t6 = (): void => {
  it("a PATH without the binary resolves to undefined", () => {
    expect(resolveGitleaksBinary({ pathEnv: makeTmp() })).toBeUndefined();
  });
};

const resolvegitleaksbinary_t7 = (): void => {
  it("a symlink resolves to its target path and target bytes", () => {
    const dir = makeTmp();
    const target = fakeBin(dir, "target bytes", "gitleaks-real");
    const link = join(makeTmp(), "gitleaks");
    symlinkSync(target, link);
    const result = resolveGitleaksBinary({
      pathEnv: link.slice(0, link.length - "gitleaks".length - 1),
    });
    expect(result?.path).toBe(realpathSync(target));
    expect(result?.sha256).toBe(sha256Of("target bytes"));
  });
};

const resolvegitleaksbinary_t8 = (): void => {
  it("win32 resolves PATHEXT candidates (gitleaks.exe)", () => {
    const dir = makeTmp();
    const bin = fakeBin(dir, "windows bytes", "gitleaks.exe");
    const result = resolveGitleaksBinary({
      pathEnv: dir,
      pathExt: ".COM;.EXE;.BAT",
      platform: "win32",
    });
    expect(result?.path).toBe(realpathSync(bin));
    expect(result?.sha256).toBe(sha256Of("windows bytes"));
  });
};

const resolvegitleaksbinary_t9 = (): void => {
  it("posix does not pick up gitleaks.exe (name mismatch)", () => {
    const dir = makeTmp();
    fakeBin(dir, "windows bytes", "gitleaks.exe");
    expect(resolveGitleaksBinary({ pathEnv: dir, platform: "linux" })).toBeUndefined();
  });
};

const resolvegitleaksbinary_t10 = (): void => {
  it("a chosen file whose bytes cannot be hashed fails closed (undefined) — later PATH entries are not consulted", () => {
    const dirA = makeTmp();
    const dirB = makeTmp();
    fakeBin(dirA, "unreadable winner");
    const binB = fakeBin(dirB, "would-be fallback");
    const readFile = vi.fn(() => {
      throw new Error("EACCES");
    });
    const stat = vi.fn((path: string) => statSync(path));
    const result = resolveGitleaksBinary({
      pathEnv: [dirA, dirB].join(delimiter),
      stat,
      readFile,
    });
    // execvp would spawn the FIRST executable hit — running dirB's binary
    // instead would attest a different file than a bare-name exec. A binary
    // we cannot hash is a binary we cannot run: missing, not "fallback".
    expect(result).toBeUndefined();
    expect(binB).toBeDefined();
    expect(stat.mock.calls.every((call) => !call[0].includes(dirB))).toBe(true);
  });
};

describe("resolveGitleaksBinary", () => {
  resolvegitleaksbinary_t1();
  resolvegitleaksbinary_t2();
  resolvegitleaksbinary_t3();
  resolvegitleaksbinary_t4();
  resolvegitleaksbinary_t5();
  resolvegitleaksbinary_t6();
  resolvegitleaksbinary_t7();
  resolvegitleaksbinary_t8();
  resolvegitleaksbinary_t9();
  resolvegitleaksbinary_t10();
});

const resolvegitleaksbinary_empty_path_segments_t1 = (): void => {
  it("does not search the current directory when PATH is empty", () => {
    const stat = vi.fn(() => ({ isFile: () => true }));
    const access = vi.fn(() => undefined);

    const resolved = resolveGitleaksBinary({
      pathEnv: "",
      stat,
      access,
    });

    // execvp would read an empty segment as `.`; a scan running from inside
    // an untrusted checkout must not pick up ./gitleaks as the trusted tool.
    expect(resolved).toBeUndefined();
    expect(stat).not.toHaveBeenCalled();
  });
};

const resolvegitleaksbinary_empty_path_segments_t2 = (): void => {
  it("skips the empty segment but still searches real PATH entries", () => {
    const stat = vi.fn((path: string) => ({
      isFile: () => path.endsWith("gitleaks"),
    }));
    const access = vi.fn(() => undefined);

    const resolved = resolveGitleaksBinary({
      pathEnv: ":/usr/local/bin",
      stat,
      access,
      realpath: (path: string) => path,
      readFile: () => Buffer.from("gitleaks bytes\n"),
    });

    expect(resolved).toBeDefined();
    expect(resolved?.path).toContain("/usr/local/bin");
  });
};

describe("resolveGitleaksBinary empty PATH segments", () => {
  resolvegitleaksbinary_empty_path_segments_t1();
  resolvegitleaksbinary_empty_path_segments_t2();
});
