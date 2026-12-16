// Tests for release tarball archive verification.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkTarHeaders } from "./release-archive-check.js";
import { tarArchive, tarHeader } from "./release-tar.fixture.js";
import {
  captureError,
  cleanupReleaseSpies,
  createTmp,
  fakeCli,
  good,
  NAME,
  pack,
  setupReleaseSpies,
  VERSION,
} from "./release-tarball.fixture.js";
import { checkVersions, RELEASE_DIR, releaseName, verify } from "./release-tarball.js";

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

describe("release archive verify basics", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanupReleaseSpies);

  it("accepts an archive with the release tar flags whose CLI reports the version and finds the secret", () => {
    const tmp = createTmp();
    const archive = pack(tmp, good);
    expect(checkTarHeaders(readFileSync(archive))).toEqual([]);
    verify(archive);
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(
      `release-tarball: verified ${NAME} (--version ${VERSION}, scan found 1 finding)`,
    );
  });

  it("rejects an archive with a builder-owned tar header", () => {
    const tmp = createTmp();
    const archive = join(tmp, "owned.tgz");
    writeFileSync(archive, tarArchive([tarHeader({ uid: 1000 })]));
    expect(() => {
      verify(archive);
    }).toThrow(/uid is not 0/);
  });

  it("rejects forbidden paths", () => {
    const tmp = createTmp();
    expect(() => {
      verify(pack(tmp, { ...good, ".env": "x\n" }));
    }).toThrow(`forbidden paths in the archive:\n${NAME}/.env`);
  });
});

describe("release archive verify build paths", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanupReleaseSpies);

  it("rejects a home-folder build path but accepts a temporary-directory one", () => {
    const tmp = createTmp();
    const home = pack(tmp, {
      ...good,
      "node_modules/.pnpm/@codescan+core@file++++Users+alice+work+packages+core_x/index.js": "x\n",
    });
    const message = captureError(() => {
      verify(home);
    });
    expect(message).toMatch(/(?:entry|entries) contain/);
    expect(message).toMatch(/temporary directory/);
    expect(message).not.toContain("alice");

    const temporary = pack(tmp, {
      ...good,
      "node_modules/.pnpm/@codescan+core@file++++var+folders+tmp+build+packages+core_x/index.js":
        "x\n",
    });
    expect(() => {
      verify(temporary);
    }).not.toThrow();
  });
});

describe("release archive verify home folders", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanupReleaseSpies);

  it.each([
    "file++++home+bob+src+packages+core_x",
    "file++++root+src+packages+core_x",
    "file++++private+var+root+src+packages+core_x",
    "file++++var+home+alice+src+packages+core_x",
    "file++++mnt+c+Users+alice+src+packages+core_x",
  ])("rejects a build path under another home folder: %s", (folder) => {
    const tmp = createTmp();
    const path = `node_modules/.pnpm/@codescan+core@${folder}/index.js`;
    expect(() => {
      verify(pack(tmp, { ...good, [path]: "x\n" }));
    }).toThrow(/temporary directory/);
  });

  it("accepts folders that are only called home", () => {
    const tmp = createTmp();
    expect(() => {
      verify(
        pack(tmp, {
          ...good,
          "dist/home/components/a.js": "x\n",
          "node_modules/.pnpm/@codescan+core@file++++tmp+nursing-home+core_x/a.js": "x\n",
        }),
      );
    }).not.toThrow();
  });
});

describe("release archive verify failures", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanupReleaseSpies);

  it("rejects an empty archive", () => {
    const tmp = createTmp();
    const archive = join(tmp, "empty.tgz");
    writeFileSync(archive, gzipSync(Buffer.alloc(1024)));
    expect(() => {
      verify(archive);
    }).toThrow("the archive is empty");
  });

  it("reports an unreadable archive with the tar exit code", () => {
    const tmp = createTmp();
    expect(() => {
      verify(join(tmp, "missing.tgz"));
    }).toThrow(new RegExp("tar tzf: exit \\d+ \\(expected 0\\)"));
  });

  it("rejects a CLI whose --version differs from VERSION", () => {
    const tmp = createTmp();
    expect(() => {
      verify(pack(tmp, { ...good, "bin/code-scanner": fakeCli("9.9.9") }));
    }).toThrow("--version is 9.9.9, VERSION is 1.2.3");
  });

  it("rejects a scan that exits clean instead of reporting the finding", () => {
    const tmp = createTmp();
    expect(() => {
      verify(pack(tmp, { ...good, "bin/code-scanner": fakeCli(VERSION, 0) }));
    }).toThrow(/scan of the synthetic fixture .*: exit 0 \(expected 1\)/);
  });
});

describe("release archive verify scan output", () => {
  beforeEach(setupReleaseSpies);
  afterEach(cleanupReleaseSpies);

  it("rejects a scan whose output lacks the finding", () => {
    const tmp = createTmp();
    expect(() => {
      verify(
        pack(tmp, {
          ...good,
          "bin/code-scanner": fakeCli(VERSION, 1, "0 findings"),
        }),
      );
    }).toThrow("scan did not report the finding");
  });
});
