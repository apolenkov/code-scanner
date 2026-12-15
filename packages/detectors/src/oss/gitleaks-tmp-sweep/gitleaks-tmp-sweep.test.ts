import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  cleanupDiagnostics,
  markLiveTempDir,
  removeLiveTempDirsSync,
  sweepStaleTempDirs,
  TEMP_PREFIX,
  unmarkLiveTempDir,
} from "./gitleaks-tmp-sweep.js";

const fsSpy = vi.hoisted(() => ({ rmOptions: vi.fn() }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    rmSync: ((path: string, options?: unknown) => {
      fsSpy.rmOptions(options);
      actual.rmSync(path, options as never);
    }) as typeof actual.rmSync,
  };
});

const SECOND = 1000;
// The documented staleness threshold is one hour; the tests pin it as a contract.
const STALE_TEMP_AGE_MS = 60 * 60 * SECOND;
const OLD = STALE_TEMP_AGE_MS + 60 * SECOND;
const makeBase = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "sweep-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const age = (path: string, ageMs: number): void => {
  const when = new Date(Date.now() - ageMs);
  utimesSync(path, when, when);
};

/** Synthetic leftover: a dir holding a fake plaintext report. `pid` selects
 * the name form: a number gives `<prefix><pid>-<suffix>`, undefined the
 * legacy PID-less form. The suffix is 6 chars like mkdtemp's. */
const makeLeftover = (
  ...[base, pid, ageMs, suffix = "aB3dE6"]: [string, number | undefined, number, string?]
): string => {
  const pidPart = pid === undefined ? "" : `${String(pid)}-`;
  const dir = join(base, `${TEMP_PREFIX}${pidPart}${suffix}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "report.json"), "[]");
  age(dir, ageMs);
  return dir;
};

/** A PID that exited a moment ago — ESRCH for process.kill(pid, 0). */
const deadPid = (): number => {
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  return pid;
};
// A different, live process that is not us: our parent.
const LIVE_OTHER_PID = process.ppid;

// Permissions are not enforced for root or on Windows.
const enforced = process.getuid?.() !== 0 && process.platform !== "win32";

const sweepstaletempdirs_t1 = (): void => {
  it("removes the dir of a dead process at once, whatever its age", () => {
    const base = makeBase();
    const old = makeLeftover(base, deadPid(), OLD, "aaaaaa");
    const fresh = makeLeftover(base, deadPid(), SECOND, "bbbbbb");
    expect(sweepStaleTempDirs(base)).toBe(0);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(false);
  });
};

const sweepstaletempdirs_t2 = (): void => {
  it("keeps a fresh unregistered dir of this process (creation race) until it ages", () => {
    const base = makeBase();
    const fresh = makeLeftover(base, process.pid, SECOND, "aaaaaa");
    const old = makeLeftover(base, process.pid, OLD, "bbbbbb");
    sweepStaleTempDirs(base);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });
};

const sweepstaletempdirs_t3 = (): void => {
  it("keeps a fresh dir whose process is still alive", () => {
    const base = makeBase();
    const live = makeLeftover(base, LIVE_OTHER_PID, SECOND);
    sweepStaleTempDirs(base);
    expect(existsSync(live)).toBe(true);
  });
};

const sweepstaletempdirs_t4 = (): void => {
  it("keeps an old dir whose process is still alive (suspended or slow scan)", () => {
    const base = makeBase();
    const live = makeLeftover(base, LIVE_OTHER_PID, OLD);
    sweepStaleTempDirs(base);
    expect(existsSync(live)).toBe(true);
  });
};

const sweepstaletempdirs_t5 = (): void => {
  it("removes an old PID-less legacy dir but keeps a fresh one", () => {
    const base = makeBase();
    const old = makeLeftover(base, undefined, OLD, "aaaaaa");
    const fresh = makeLeftover(base, undefined, SECOND, "bbbbbb");
    sweepStaleTempDirs(base);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });
};

const sweepstaletempdirs_t6 = (): void => {
  it("tells a live scan of this process from a leftover with a recycled PID", () => {
    const base = makeBase();
    const live = makeLeftover(base, process.pid, OLD);
    markLiveTempDir(live);
    sweepStaleTempDirs(base);
    expect(existsSync(live)).toBe(true);
    unmarkLiveTempDir(live);
    sweepStaleTempDirs(base);
    expect(existsSync(live)).toBe(false);
  });
};

const sweepstaletempdirs_t7 = (): void => {
  it("removes every registered dir of this process synchronously and forgets it", () => {
    const base = makeBase();
    const first = makeLeftover(base, process.pid, SECOND, "aaaaaa");
    const second = makeLeftover(base, process.pid, SECOND, "bbbbbb");
    const unrelated = makeLeftover(base, process.pid, SECOND, "cccccc");
    markLiveTempDir(first);
    markLiveTempDir(second);
    removeLiveTempDirsSync();
    expect(existsSync(first)).toBe(false);
    expect(existsSync(second)).toBe(false);
    expect(existsSync(unrelated)).toBe(true);
    // The registry is empty afterwards: a repeat call is a harmless no-op.
    expect(() => removeLiveTempDirsSync()).not.toThrow();
  });
};

const sweepstaletempdirs_t8 = (): void => {
  it("retries a transient removal failure on the forced-exit path", () => {
    const dir = makeLeftover(makeBase(), process.pid, SECOND, "aaaaaa");
    markLiveTempDir(dir);
    fsSpy.rmOptions.mockClear();
    removeLiveTempDirsSync();
    expect(existsSync(dir)).toBe(false);
    expect(
      fsSpy.rmOptions.mock.calls.some(([options]) =>
        Boolean(options && typeof options === "object" && "maxRetries" in options),
      ),
    ).toBe(true);
  });
};

const sweepstaletempdirs_t9 = (): void => {
  it("ignores names that are not the exact temp-dir form", () => {
    const base = makeBase();
    const names = [
      "someone-elses-old",
      `${TEMP_PREFIX}old`,
      `${TEMP_PREFIX}${String(deadPid())}-toolong1`,
      `x${TEMP_PREFIX}aB3dE6`,
    ];
    const dirs = names.map((name) => {
      const dir = join(base, name);
      mkdirSync(dir);
      age(dir, OLD);
      return dir;
    });
    sweepStaleTempDirs(base);
    expect(dirs.map((dir) => existsSync(dir))).toEqual(dirs.map(() => true));
  });
};

const sweepstaletempdirs_t10 = (): void => {
  it("does not follow a symlink with the temp name, nor delete its target", () => {
    const base = makeBase();
    const target = join(base, "target-dir");
    mkdirSync(target);
    writeFileSync(join(target, "report.json"), "[]");
    age(target, OLD);
    const link = join(base, `${TEMP_PREFIX}aB3dE6`);
    symlinkSync(target, link);
    sweepStaleTempDirs(base);
    expect(existsSync(join(target, "report.json"))).toBe(true);
    expect(existsSync(link)).toBe(true);
  });
};

const sweepstaletempdirs_t11 = (): void => {
  it("deletes a symlink inside an orphan without touching what it points to", () => {
    const base = makeBase();
    const outside = join(makeBase(), "outside.txt");
    writeFileSync(outside, "keep");
    const orphan = makeLeftover(base, deadPid(), OLD);
    symlinkSync(outside, join(orphan, "link-to-outside"));
    age(orphan, OLD);
    sweepStaleTempDirs(base);
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(outside)).toBe(true);
  });
};

const sweepstaletempdirs_t12 = (): void => {
  it("ignores a temp-named regular file", () => {
    const base = makeBase();
    const file = join(base, `${TEMP_PREFIX}aB3dE6`);
    writeFileSync(file, "x");
    age(file, OLD);
    sweepStaleTempDirs(base);
    expect(existsSync(file)).toBe(true);
  });
};

const sweepstaletempdirs_t13 = (): void => {
  it("skips directories owned by another user", () => {
    const base = makeBase();
    const old = makeLeftover(base, deadPid(), OLD);
    sweepStaleTempDirs(base, (process.getuid?.() ?? 0) + 1);
    expect(existsSync(old)).toBe(true);
  });
};

const sweepstaletempdirs_t14 = (): void => {
  it.skipIf(!enforced)("counts a removal failure instead of throwing", () => {
    const base = makeBase();
    const old = makeLeftover(base, deadPid(), OLD);
    const locked = join(old, "locked");
    mkdirSync(locked);
    writeFileSync(join(locked, "f"), "x");
    chmodSync(locked, 0o500);
    age(old, OLD); // mkdir above refreshed mtime
    try {
      expect(sweepStaleTempDirs(base)).toBe(1);
    } finally {
      chmodSync(locked, 0o700);
    }
  });
};

const sweepstaletempdirs_t15 = (): void => {
  it("returns 0 for a missing base directory", () => {
    expect(sweepStaleTempDirs(join(makeBase(), "absent"))).toBe(0);
  });
};

describe("sweepStaleTempDirs", () => {
  sweepstaletempdirs_t1();
  sweepstaletempdirs_t2();
  sweepstaletempdirs_t3();
  sweepstaletempdirs_t4();
  sweepstaletempdirs_t5();
  sweepstaletempdirs_t6();
  sweepstaletempdirs_t7();
  sweepstaletempdirs_t8();
  sweepstaletempdirs_t9();
  sweepstaletempdirs_t10();
  sweepstaletempdirs_t11();
  sweepstaletempdirs_t12();
  sweepstaletempdirs_t13();
  sweepstaletempdirs_t14();
  sweepstaletempdirs_t15();
});

const cleanupdiagnostics_t1 = (): void => {
  it("is empty when nothing failed, otherwise one neutral path-free note", () => {
    expect(cleanupDiagnostics(true, 0)).toEqual([]);
    (
      [
        [false, 0],
        [true, 2],
        [false, 2],
      ] as const
    ).forEach(([own, stale]) => {
      expect(cleanupDiagnostics(own, stale)).toEqual([
        {
          code: "oss-gitleaks-cleanup",
          message: "temp files could not be cleaned",
        },
      ]);
    });
  });
};

describe("cleanupDiagnostics", () => {
  cleanupdiagnostics_t1();
});
