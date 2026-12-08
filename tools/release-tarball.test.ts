import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkVersions,
  cli,
  forbiddenEntries,
  main,
  RELEASE_DIR,
  releaseName,
  verify,
} from "./release-tarball.js";

// Only `pnpm deploy` and the built CLI are stubbed; tar is the real one.
const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFileSync: exec,
}));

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

describe("forbiddenEntries", () => {
  const forbidden = [
    "code-scanner-1.2.3/.env",
    "code-scanner-1.2.3/.env.local",
    "code-scanner-1.2.3/.git/config",
    "code-scanner-1.2.3/.worktrees/x/a.js",
    "code-scanner-1.2.3/code-scanner-report-2026/summary.json",
    "code-scanner-1.2.3/history.db",
    "code-scanner-1.2.3/x/pi-profile/auth.json",
    "code-scanner-1.2.3/x/pi-profile/models-store.json",
    "code-scanner-1.2.3/sessions/a.jsonl",
  ];
  const allowed = [
    "code-scanner-1.2.3/bin/code-scanner",
    "code-scanner-1.2.3/dist/apps/cli/src/report-paths.js",
    "code-scanner-1.2.3/dist/apps/cli/src/run-report-pi.js",
    "code-scanner-1.2.3/x/pi-profile/models.json",
    "code-scanner-1.2.3/.gitignore",
    // pnpm names virtual-store dirs after the build path
    "code-scanner-1.2.3/node_modules/.pnpm/@codescan+core@file++++a+.worktrees+release+packages+core_x/node_modules/@codescan/core/dist/index.js",
  ];
  it("flags secrets, VCS data, databases, reports and sessions", () => {
    expect(forbiddenEntries(forbidden)).toEqual(forbidden);
  });
  it("lets ordinary files and pnpm build-path directory names through", () => {
    expect(forbiddenEntries(allowed)).toEqual([]);
  });
});

const VERSION = "1.2.3";
const NAME = releaseName(VERSION);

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
    for (const [rel, text] of Object.entries(files)) {
      const path = join(src, NAME, rel);
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
      if (rel.startsWith("bin/")) chmodSync(path, 0o755);
    }
    const archive = join(tmp, `${NAME}.tgz`);
    sh("tar", ["-czf", archive, "-C", src, NAME]);
    return archive;
  };
  const good = {
    "bin/code-scanner": fakeCli(VERSION),
    VERSION: `${VERSION}\n`,
  };

  describe("verify", () => {
    it("accepts an archive whose CLI reports the version and finds the secret", () => {
      verify(pack(good));
      expect(vi.mocked(console.log)).toHaveBeenCalledWith(
        `release-tarball: verified ${NAME} (--version ${VERSION}, scan found 1 finding)`,
      );
    });

    it("rejects forbidden paths", () => {
      expect(() => {
        verify(pack({ ...good, ".env": "x\n" }));
      }).toThrow(`forbidden paths in the archive:\n${NAME}/.env`);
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
     * Stub of `git describe --tags --exact-match HEAD`, `pnpm deploy --prod
     * <root>` and the wrapper's --version; `tag: null` means no tag on HEAD.
     */
    const stubTools = (
      printedVersion = VERSION,
      tag: string | null = `v${VERSION}`,
    ): void => {
      exec.mockImplementation(
        (file: string, args: string[], options?: object): string => {
          if (file === "git") {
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
      expect(exec.mock.calls[0]).toEqual([
        "pnpm",
        ["--filter", "@codescan/cli", "deploy", "--prod", staged],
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
