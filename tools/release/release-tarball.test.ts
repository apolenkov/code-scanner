// Tests for release tarball building, CLI dispatch and release metadata.
import type * as nodeChildProcess from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cleanupReleaseSpies,
  COMMIT_TIME,
  createTmp,
  errors,
  expectPnpmDeploy,
  good,
  makeRepo,
  NAME,
  pack,
  setupReleaseSpies,
  stubTools,
  VERSION,
} from "./release-tarball.fixture.js";
import { cli, main, RELEASE_DIR, verify } from "./release-tarball.js";

// Only pnpm deploy, git and the built CLI are stubbed; tar is the real one.
const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof nodeChildProcess>()),
  execFileSync: exec,
}));

const cleanup = (): void => {
  cleanupReleaseSpies();
  exec.mockReset();
};

describe("the script under plain node", () => {
  it("resolves its imports without a bundler", async () => {
    const { spawnSync: spawn } =
      await vi.importActual<typeof nodeChildProcess>("node:child_process");
    const run = spawn(
      process.execPath,
      [join(import.meta.dirname, "release-tarball.ts"), "verify", "x.tgz"],
      { encoding: "utf8" },
    );
    expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
  });
});

const octalField = (header: Buffer, start: number, end: number): number => {
  const raw = header.toString("utf8", start, end);
  const nul = raw.indexOf("\0");
  const text = (nul === -1 ? raw : raw.slice(0, nul)).trim();
  return Number.parseInt(text || "0", 8);
};

interface MtimeState {
  readonly offset: number;
  readonly times: string;
  readonly done: boolean;
}

const scanMtimeBlock = (state: MtimeState, index: number, tar: Buffer): MtimeState => {
  if (state.done || state.offset !== index * 512) return state;
  const header = tar.subarray(state.offset, state.offset + 512);
  if (header.every((byte) => byte === 0)) return { ...state, done: true };
  const type = header.toString("ascii", 156, 157);
  const size = octalField(header, 124, 136);
  const times = ["x", "g", "L", "K"].includes(type)
    ? state.times
    : `${state.times}${String(octalField(header, 136, 148))}\n`;
  return {
    offset: state.offset + 512 + Math.ceil(size / 512) * 512,
    times,
    done: false,
  };
};

/** mtimes of the real entries in a gzipped tar, pax metadata blocks excluded. */
const entryMtimes = (archive: Buffer): number[] => {
  const tar = gunzipSync(archive);
  const blocks = Array.from({ length: Math.floor(tar.length / 512) }, (_, index) => index);
  const state = blocks.reduce((current, index) => scanMtimeBlock(current, index, tar), {
    offset: 0,
    times: "",
    done: false,
  });
  return state.times === "" ? [] : state.times.slice(0, -1).split("\n").map(Number);
};

describe("release archive main staging", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("stages a trimmed release and packs an archive that verify accepts", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec);
    main(repo);

    const staged = join(repo, RELEASE_DIR, NAME);
    expectPnpmDeploy(exec, repo, staged);
    expect(readFileSync(join(staged, "VERSION"), "utf8")).toBe("1.2.3\n");
    ["pnpm-lock.yaml", "pnpm-workspace.yaml"].forEach((junk) => {
      expect(existsSync(join(staged, junk))).toBe(false);
    });
    expect(existsSync(join(staged, "node_modules/.pnpm/lock.yaml"))).toBe(false);
    expect(JSON.parse(readFileSync(join(staged, "package.json"), "utf8"))).toEqual({
      name: "cli",
    });

    const archive = join(repo, RELEASE_DIR, `${NAME}.tgz`);
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(`release-tarball: ${archive}`);
    verify(archive);
  });
});

describe("release archive main headers", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("stamps every archive entry with the commit time of HEAD", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec);
    main(repo);

    const archive = readFileSync(join(repo, RELEASE_DIR, `${NAME}.tgz`));
    expect(new Set(entryMtimes(archive))).toEqual(new Set([COMMIT_TIME]));
    expect(existsSync(join(repo, RELEASE_DIR, `${NAME}.tar`))).toBe(false);
  });

  it("writes an archive whose gzip header has no build time or file name", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec);
    main(repo);

    const archive = readFileSync(join(repo, RELEASE_DIR, `${NAME}.tgz`));
    expect(archive.readUInt32LE(4)).toBe(0);
    expect(archive.readUInt8(3) & 0x08).toBe(0);
  });
});

describe("release archive main checksum", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("writes a checksum file next to the archive in the shasum format", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec);
    main(repo);

    const outDir = join(repo, RELEASE_DIR);
    const digest = createHash("sha256")
      .update(readFileSync(join(outDir, `${NAME}.tgz`)))
      .digest("hex");
    expect(readFileSync(join(outDir, `${NAME}.tgz.sha256`), "utf8")).toBe(
      `${digest}  ${NAME}.tgz\n`,
    );
  });

  it("clears stale output from an earlier run", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    const stale = join(repo, RELEASE_DIR, "old.txt");
    mkdirSync(join(repo, RELEASE_DIR), { recursive: true });
    writeFileSync(stale, "old\n");
    stubTools(exec);
    main(repo);
    expect(existsSync(stale)).toBe(false);
  });
});

describe("release archive license", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("ships the repository license inside the archive", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec);
    main(repo);
    expect(readFileSync(join(repo, RELEASE_DIR, NAME, "LICENSE"), "utf8")).toBe("MIT License\n");
  });
});

describe("release archive main version checks", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("exits before packing when the versions disagree", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp, VERSION, "1.2.4");
    stubTools(exec);
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${String(code)}`);
    });
    expect(() => {
      main(repo);
    }).toThrow("exit 1");
    expect(errors()).toContain("root package.json is 1.2.4");
    expect(exec.mock.calls.some(([file]) => file === "tar")).toBe(false);
  });

  it("exits before packing when the tag on HEAD disagrees with the version", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec, { printedVersion: VERSION, tag: "v9.9.9" });
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${String(code)}`);
    });
    expect(() => {
      main(repo);
    }).toThrow("exit 1");
    expect(errors()).toContain("tag is v9.9.9");
    expect(exec.mock.calls.some(([file]) => file === "tar")).toBe(false);
  });
});

describe("release archive main failures", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("builds an archive when HEAD carries no tag", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec, { printedVersion: VERSION, tag: null });
    main(repo);
    expect(existsSync(join(repo, RELEASE_DIR, `${NAME}.tgz`))).toBe(true);
  });

  it("fails when git cannot report the commit time", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    stubTools(exec, {
      printedVersion: VERSION,
      tag: `v${VERSION}`,
      commitSeconds: COMMIT_TIME,
      commitError: new Error("git log failed"),
    });
    expect(() => {
      main(repo);
    }).toThrow("git log failed");
    expect(exec.mock.calls.some(([file]) => file === "tar")).toBe(false);
  });
});

describe("release archive main missing version", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("fails when a package.json has no version", () => {
    const tmp = createTmp();
    const repo = makeRepo(tmp);
    writeFileSync(join(repo, "apps/cli/package.json"), "{}");
    expect(() => {
      main(repo);
    }).toThrow("apps/cli/package.json: no version");
  });
});

describe("release archive cli verification", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("verifies the archive named after the verify command", () => {
    const tmp = createTmp();
    expect(cli(["verify", pack(tmp, good)])).toBe(0);
  });

  it("returns 1 and prints the reason when verification fails", () => {
    const tmp = createTmp();
    expect(cli(["verify", join(tmp, "missing.tgz")])).toBe(1);
    expect(errors()).toContain("release-tarball: tar tzf: exit");
  });

  it("prints usage for anything else", () => {
    expect(cli(["verify"])).toBe(1);
    expect(cli(["build"])).toBe(1);
    expect(errors()).toContain("usage: release-tarball.ts");
  });
});

describe("release archive cli build", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanup);

  it("builds the release when called without arguments", () => {
    const tmp = createTmp();
    exec.mockImplementation(() => {
      throw new Error("stubbed pnpm failed");
    });
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, "apps/cli"), { recursive: true });
    writeFileSync(join(repo, "apps/cli/package.json"), JSON.stringify({ version: VERSION }));
    expect(cli([], repo)).toBe(1);
    expect(errors()).toContain("release-tarball: stubbed pnpm failed");
  });

  it("reports a non-Error failure as text", () => {
    const tmp = createTmp();
    exec.mockImplementation(() => {
      // Throws the reason as it is, not an Error.
      AbortSignal.abort("boom").throwIfAborted();
      return "";
    });
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, "apps/cli"), { recursive: true });
    writeFileSync(join(repo, "apps/cli/package.json"), JSON.stringify({ version: VERSION }));
    expect(cli([], repo)).toBe(1);
    expect(errors()).toContain("release-tarball: boom");
  });
});
