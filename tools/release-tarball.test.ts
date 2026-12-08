import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkTarHeaders, RELEASE_TAR_FLAGS } from "./release-archive-check.js";
import { tarArchive, tarHeader } from "./release-tar.fixture.js";
import {
  checkVersions,
  cli,
  main,
  RELEASE_DIR,
  releaseName,
  verify,
} from "./release-tarball.js";

// Only pnpm deploy, git and the built CLI are stubbed; tar is the real one.
const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFileSync: exec,
}));

describe("the script under plain node", () => {
  it("resolves its imports without a bundler", async () => {
    const { spawnSync: spawn } =
      await vi.importActual<typeof import("node:child_process")>(
        "node:child_process",
      );
    const run = spawn(
      process.execPath,
      [join(import.meta.dirname, "release-tarball.ts"), "verify", "x.tgz"],
      { encoding: "utf8" },
    );
    expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
  });
});

describe("releaseName", () => {
  it("names the directory and archive after the version", () => {
    expect(releaseName("1.2.3")).toBe("code-scanner-1.2.3");
  });
});

describe("checkVersions", () => {
  const ok = { root: "1.2.3", cli: "1.2.3", cliVersion: "1.2.3" };

  it("accepts equal versions with and without a matching tag", () => {
    expect(checkVersions(ok)).toEqual([]);
    expect(checkVersions({ ...ok, tag: "v1.2.3" })).toEqual([]);
  });
  it("reports a package.json / CLI_VERSION mismatch", () => {
    expect(checkVersions({ ...ok, cliVersion: "1.2.4" })).toHaveLength(1);
    expect(checkVersions({ ...ok, root: "1.2.4" })).toHaveLength(1);
  });
  it("reports a tag that differs from v<version>", () => {
    const [error] = checkVersions({ ...ok, tag: "v1.2.4" });
    expect(error).toContain("v1.2.3");
    expect(error).toContain("v1.2.4");
    expect(checkVersions({ ...ok, tag: "1.2.3" })).toHaveLength(1);
  });
  it("treats an empty tag as unset", () => {
    expect(checkVersions({ ...ok, tag: "" })).toEqual([]);
  });
});

describe("RELEASE_DIR", () => {
  it("is a fixed path below dist/ that cannot reach the repository root", () => {
    expect(RELEASE_DIR).toBe("dist/release");
    expect(RELEASE_DIR.split("/")).not.toContain("..");
    expect(RELEASE_DIR.startsWith("/")).toBe(false);
  });
});

const VERSION = "1.2.3";
const NAME = releaseName(VERSION);
const COMMIT_TIME = 1_700_000_000;
const OLD_TIME = 1_600_000_000;

/** Sets atime and mtime on a tree, as the release script does before packing. */
const stamp = (path: string, seconds: number): void => {
  const stat = lstatSync(path);
  if (stat.isDirectory())
    for (const entry of readdirSync(path)) stamp(join(path, entry), seconds);
  const time = new Date(seconds * 1000);
  if (stat.isSymbolicLink()) lutimesSync(path, time, time);
  else utimesSync(path, time, time);
};

const octalField = (header: Buffer, start: number, end: number): number => {
  const raw = header.toString("utf8", start, end);
  const nul = raw.indexOf("\0");
  const text = (nul === -1 ? raw : raw.slice(0, nul)).trim();
  return Number.parseInt(text || "0", 8);
};

/** mtimes of the real entries in a gzipped tar, pax metadata blocks excluded. */
const entryMtimes = (archive: Buffer): number[] => {
  const tar = gunzipSync(archive);
  const times: number[] = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const type = header.toString("ascii", 156, 157);
    if (!["x", "g", "L", "K"].includes(type))
      times.push(octalField(header, 136, 148));
    const size = octalField(header, 124, 136);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return times;
};

/** Synthetic stand-in for the built CLI: reports `version`, finds one secret. */
const fakeCli = (
  version: string,
  scanExit = 1,
  scanOut = "1 finding",
): string =>
  `#!/bin/sh
case "$1" in
  --version) echo ${version} ;;
  scan) echo "${scanOut}"; exit ${String(scanExit)} ;;
esac
`;

const sh = (file: string, args: string[]): void => {
  const r = spawnSync(file, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${file} ${args.join(" ")}: ${r.stderr}`);
};

describe("release archive", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "release-test-"));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    exec.mockReset();
    rmSync(tmp, { recursive: true, force: true });
  });

  const errors = (): string =>
    vi
      .mocked(console.error)
      .mock.calls.map((c) => String(c[0]))
      .join("\n");

  /** Packs a release directory the way main() does. */
  const pack = (files: Record<string, string>): string => {
    const src = join(tmp, "src");
    rmSync(src, { recursive: true, force: true });
    for (const [rel, text] of Object.entries(files)) {
      const path = join(src, NAME, rel);
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
      if (rel.startsWith("bin/")) chmodSync(path, 0o755);
    }
    stamp(join(src, NAME), COMMIT_TIME);
    const tarFile = join(tmp, `${NAME}.tar`);
    sh("tar", ["-cf", tarFile, ...RELEASE_TAR_FLAGS, "-C", src, NAME]);
    const archive = join(tmp, `${NAME}.tgz`);
    writeFileSync(archive, gzipSync(readFileSync(tarFile)));
    return archive;
  };
  const good = {
    "bin/code-scanner": fakeCli(VERSION),
    VERSION: `${VERSION}\n`,
  };

  describe("verify", () => {
    it("accepts an archive with the release tar flags whose CLI reports the version and finds the secret", () => {
      const archive = pack(good);
      expect(checkTarHeaders(readFileSync(archive))).toEqual([]);
      verify(archive);
      expect(vi.mocked(console.log)).toHaveBeenCalledWith(
        `release-tarball: verified ${NAME} (--version ${VERSION}, scan found 1 finding)`,
      );
    });

    it("rejects an archive with a builder-owned tar header", () => {
      const archive = join(tmp, "owned.tgz");
      writeFileSync(archive, tarArchive([tarHeader({ uid: 1000 })]));
      expect(() => {
        verify(archive);
      }).toThrow(/uid is not 0/);
    });

    it("rejects forbidden paths", () => {
      expect(() => {
        verify(pack({ ...good, ".env": "x\n" }));
      }).toThrow(`forbidden paths in the archive:\n${NAME}/.env`);
    });

    it("rejects a home-folder build path but accepts a temporary-directory one", () => {
      const home = pack({
        ...good,
        "node_modules/.pnpm/@codescan+core@file++++Users+alice+work+packages+core_x/index.js":
          "x\n",
      });
      let message = "";
      try {
        verify(home);
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/entr(?:y|ies) contain/);
      expect(message).toMatch(/temporary directory/);
      expect(message).not.toContain("alice");

      const temporary = pack({
        ...good,
        "node_modules/.pnpm/@codescan+core@file++++var+folders+tmp+build+packages+core_x/index.js":
          "x\n",
      });
      expect(() => {
        verify(temporary);
      }).not.toThrow();
    });

    it.each([
      "file++++home+bob+src+packages+core_x",
      "file++++root+src+packages+core_x",
      "file++++private+var+root+src+packages+core_x",
      "file++++var+home+alice+src+packages+core_x",
      "file++++mnt+c+Users+alice+src+packages+core_x",
      "store/example@file++++var+home+builder+core_x",
    ])("rejects a build path under another home folder: %s", (folder) => {
      const name = folder.startsWith("store/") ? "" : "@codescan+core@";
      const path = `node_modules/.pnpm/${name}${folder}/index.js`;
      expect(() => {
        verify(pack({ ...good, [path]: "x\n" }));
      }).toThrow(/temporary directory/);
    });

    it("accepts folders that are only called home", () => {
      expect(() => {
        verify(
          pack({
            ...good,
            "dist/home/components/a.js": "x\n",
            "dist/fixtures/example@file+tmp+home+page.txt": "x\n",
            "dist/a.pnpm/example@file+tmp+home+page/b.txt": "x\n",
            "node_modules/.pnpm/example@file+tmp+home+page.txt": "x\n",
            "node_modules/.pnpm/@codescan+core@file++++tmp+nursing-home+core_x/a.js":
              "x\n",
          }),
        );
      }).not.toThrow();
    });

    it("rejects an empty archive", () => {
      const archive = join(tmp, "empty.tgz");
      writeFileSync(archive, gzipSync(Buffer.alloc(1024)));
      expect(() => {
        verify(archive);
      }).toThrow("the archive is empty");
    });

    it("reports an unreadable archive with the tar exit code", () => {
      expect(() => {
        verify(join(tmp, "missing.tgz"));
      }).toThrow(/tar tzf: exit \d+ \(expected 0\)/);
    });

    it("rejects a CLI whose --version differs from VERSION", () => {
      expect(() => {
        verify(pack({ ...good, "bin/code-scanner": fakeCli("9.9.9") }));
      }).toThrow("--version is 9.9.9, VERSION is 1.2.3");
    });

    it("rejects a scan that exits clean instead of reporting the finding", () => {
      expect(() => {
        verify(pack({ ...good, "bin/code-scanner": fakeCli(VERSION, 0) }));
      }).toThrow(/scan of the synthetic fixture .*: exit 0 \(expected 1\)/);
    });

    it("rejects a scan whose output lacks the finding", () => {
      expect(() => {
        verify(
          pack({
            ...good,
            "bin/code-scanner": fakeCli(VERSION, 1, "0 findings"),
          }),
        );
      }).toThrow("scan did not report the finding");
    });
  });

  describe("main", () => {
    /** A minimal repository: two package.json files and no release output yet. */
    const makeRepo = (cliVersion = VERSION, rootVersion = VERSION): string => {
      const repo = join(tmp, "repo");
      mkdirSync(join(repo, "apps/cli"), { recursive: true });
      writeFileSync(
        join(repo, "package.json"),
        JSON.stringify({ version: rootVersion }),
      );
      writeFileSync(
        join(repo, "apps/cli/package.json"),
        JSON.stringify({ version: cliVersion }),
      );
      return repo;
    };

    /**
     * Stub of `git log -1 --format=%ct`, `git describe --tags --exact-match
     * HEAD`, `pnpm deploy --prod <root>` and the wrapper's --version;
     * `tag: null` means no tag on HEAD.
     */
    const stubTools = (
      printedVersion = VERSION,
      tag: string | null = `v${VERSION}`,
      commitSeconds = COMMIT_TIME,
      commitError?: Error,
    ): void => {
      exec.mockImplementation(
        (file: string, args: string[], options?: object): string => {
          if (file === "git") {
            if (args[0] === "log") {
              if (commitError !== undefined) throw commitError;
              return `${String(commitSeconds)}\n`;
            }
            if (tag === null) throw new Error("no tag on HEAD");
            return `${tag}\n`;
          }
          if (file === "pnpm") {
            const root = String(args.at(-1));
            mkdirSync(join(root, "dist/apps/cli/src"), { recursive: true });
            mkdirSync(join(root, "node_modules/.pnpm"), { recursive: true });
            writeFileSync(
              join(root, "dist/apps/cli/src/cli.js"),
              `const [cmd] = process.argv.slice(2);
if (cmd === "--version") console.log("${VERSION}");
else { console.log("1 finding"); process.exitCode = 1; }
`,
            );
            writeFileSync(
              join(root, "package.json"),
              JSON.stringify({ name: "cli", dependencies: { a: "file:/x" } }),
            );
            for (const junk of [
              "pnpm-lock.yaml",
              "pnpm-workspace.yaml",
              "node_modules/.modules.yaml",
              "node_modules/.pnpm/lock.yaml",
            ])
              writeFileSync(join(root, junk), "junk\n");
            symlinkSync("package.json", join(root, "linked.json"));
            stamp(root, OLD_TIME);
            return "";
          }
          if (file === "tar") {
            const r = spawnSync(file, args, options);
            if (r.status !== 0) throw new Error("tar failed");
            return "";
          }
          return `${printedVersion}\n`;
        },
      );
    };

    it("stages a trimmed release and packs an archive that verify accepts", () => {
      const repo = makeRepo();
      stubTools();
      main(repo);

      const staged = join(repo, RELEASE_DIR, NAME);
      expect(exec.mock.calls.find(([file]) => file === "pnpm")).toEqual([
        "pnpm",
        [
          "--filter",
          "@codescan/cli",
          "deploy",
          "--prod",
          "--config.package-import-method=clone-or-copy",
          staged,
        ],
        { cwd: repo, stdio: "inherit" },
      ]);
      expect(readFileSync(join(staged, "VERSION"), "utf8")).toBe("1.2.3\n");
      for (const junk of ["pnpm-lock.yaml", "pnpm-workspace.yaml"])
        expect(existsSync(join(staged, junk))).toBe(false);
      expect(existsSync(join(staged, "node_modules/.pnpm/lock.yaml"))).toBe(
        false,
      );
      expect(
        JSON.parse(readFileSync(join(staged, "package.json"), "utf8")),
      ).toEqual({ name: "cli" });

      const archive = join(repo, RELEASE_DIR, `${NAME}.tgz`);
      expect(vi.mocked(console.log)).toHaveBeenCalledWith(
        `release-tarball: ${archive}`,
      );
      verify(archive);
    });

    it("stamps every archive entry with the commit time of HEAD", () => {
      const repo = makeRepo();
      stubTools();
      main(repo);

      const archive = readFileSync(join(repo, RELEASE_DIR, `${NAME}.tgz`));
      expect(new Set(entryMtimes(archive))).toEqual(new Set([COMMIT_TIME]));
      expect(existsSync(join(repo, RELEASE_DIR, `${NAME}.tar`))).toBe(false);
    });

    it("writes an archive whose gzip header has no build time or file name", () => {
      const repo = makeRepo();
      stubTools();
      main(repo);

      const archive = readFileSync(join(repo, RELEASE_DIR, `${NAME}.tgz`));
      expect(archive.readUInt32LE(4)).toBe(0);
      expect(archive.readUInt8(3) & 0x08).toBe(0);
    });

    it("writes a checksum file next to the archive in the shasum format", () => {
      const repo = makeRepo();
      stubTools();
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
      const repo = makeRepo();
      const stale = join(repo, RELEASE_DIR, "old.txt");
      mkdirSync(join(repo, RELEASE_DIR), { recursive: true });
      writeFileSync(stale, "old\n");
      stubTools();
      main(repo);
      expect(existsSync(stale)).toBe(false);
    });

    it("exits before packing when the versions disagree", () => {
      const repo = makeRepo(VERSION, "1.2.4");
      stubTools();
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
      const repo = makeRepo();
      stubTools(VERSION, "v9.9.9");
      vi.spyOn(process, "exit").mockImplementation((code) => {
        throw new Error(`exit ${String(code)}`);
      });
      expect(() => {
        main(repo);
      }).toThrow("exit 1");
      expect(errors()).toContain("tag is v9.9.9");
      expect(exec.mock.calls.some(([file]) => file === "tar")).toBe(false);
    });

    it("builds an archive when HEAD carries no tag", () => {
      const repo = makeRepo();
      stubTools(VERSION, null);
      main(repo);
      expect(existsSync(join(repo, RELEASE_DIR, `${NAME}.tgz`))).toBe(true);
    });

    it("fails when git cannot report the commit time", () => {
      const repo = makeRepo();
      stubTools(
        VERSION,
        `v${VERSION}`,
        COMMIT_TIME,
        new Error("git log failed"),
      );
      expect(() => {
        main(repo);
      }).toThrow("git log failed");
      expect(exec.mock.calls.some(([file]) => file === "tar")).toBe(false);
    });

    it("fails when a package.json has no version", () => {
      const repo = makeRepo();
      writeFileSync(join(repo, "apps/cli/package.json"), "{}");
      expect(() => {
        main(repo);
      }).toThrow("apps/cli/package.json: no version");
    });
  });

  describe("cli", () => {
    it("verifies the archive named after the verify command", () => {
      expect(cli(["verify", pack(good)])).toBe(0);
    });

    it("returns 1 and prints the reason when verification fails", () => {
      expect(cli(["verify", join(tmp, "missing.tgz")])).toBe(1);
      expect(errors()).toContain("release-tarball: tar tzf: exit");
    });

    it("prints usage for anything else", () => {
      expect(cli(["verify"])).toBe(1);
      expect(cli(["build"])).toBe(1);
      expect(errors()).toContain("usage: release-tarball.ts");
    });

    it("builds the release when called without arguments", () => {
      exec.mockImplementation(() => {
        throw new Error("stubbed pnpm failed");
      });
      const repo = join(tmp, "repo");
      mkdirSync(join(repo, "apps/cli"), { recursive: true });
      writeFileSync(
        join(repo, "apps/cli/package.json"),
        JSON.stringify({ version: VERSION }),
      );
      expect(cli([], repo)).toBe(1);
      expect(errors()).toContain("release-tarball: stubbed pnpm failed");
    });

    it("reports a non-Error failure as text", () => {
      exec.mockImplementation(() => {
        throw "boom";
      });
      const repo = join(tmp, "repo");
      mkdirSync(join(repo, "apps/cli"), { recursive: true });
      writeFileSync(
        join(repo, "apps/cli/package.json"),
        JSON.stringify({ version: VERSION }),
      );
      expect(cli([], repo)).toBe(1);
      expect(errors()).toContain("release-tarball: boom");
    });
  });
});
