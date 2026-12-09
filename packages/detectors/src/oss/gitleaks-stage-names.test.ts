import { describe, expect, it } from "vitest";

import {
  isArchiveName,
  planTargets,
  stagedName,
} from "./gitleaks-stage-names.js";

const MIB = 1024 * 1024;

describe("stagedName", () => {
  it.each([
    ["docs/report.docx", "docs/report.docx.zip"],
    ["a/b.XLSX", "a/b.XLSX.zip"],
    ["lib/app.jar", "lib/app.jar.zip"],
    ["slides/deck.pptx", "slides/deck.pptx.zip"],
    ["doc/letter.odt", "doc/letter.odt.zip"],
    ["srv/app.war", "srv/app.war.zip"],
    ["py/pkg.whl", "py/pkg.whl.zip"],
    ["nuget/pkg.nupkg", "nuget/pkg.nupkg.zip"],
    ["dist/pkg.tgz", "dist/pkg.tar.gz"],
    ["dist/PKG.TGZ", "dist/PKG.tar.gz"],
  ])("renames the archive container %s to %s", (tracked, staged) => {
    expect(stagedName(tracked, 10)).toBe(staged);
  });

  it.each(["bin", "pdb", "gltf", "svg"])(
    "stages a small .%s under a text name",
    (extension) => {
      expect(stagedName(`blobs/x.${extension}`, MIB)).toBe(
        `blobs/x.${extension}.codescan.txt`,
      );
    },
  );

  it("keeps a .bin over 1 MiB, images, fonts and plain names as they are", () => {
    expect(stagedName("blobs/x.bin", MIB + 1)).toBe("blobs/x.bin");
    // .dll: every real one starts with an `MZ` signature that gitleaks skips.
    for (const path of [
      "a.png",
      "a.woff",
      "a.ttf",
      "a.pdf",
      "a.exe",
      "a.dll",
      "a.apk",
      "a.ts",
    ]) {
      expect(stagedName(path, 1)).toBe(path);
    }
    expect(stagedName("noext", 1)).toBe("noext");
  });

  it("decides the text rename by name alone while the size is unknown", () => {
    expect(stagedName("x.bin", undefined)).toBe("x.bin.codescan.txt");
  });

  it.each(["yarn.lock", "a/b/yarn.lock", "YARN.LOCK", "a/Yarn.Lock"])(
    "stages %s under a text name in any case and directory",
    (tracked) => {
      expect(stagedName(tracked, 10)).toBe(`${tracked}.codescan.txt`);
    },
  );

  it("stages yarn.lock under a text name whatever its size", () => {
    expect(stagedName("yarn.lock", MIB + 1)).toBe("yarn.lock.codescan.txt");
    expect(stagedName("yarn.lock", undefined)).toBe("yarn.lock.codescan.txt");
  });

  it.each(["yarn.lock.bak", "my-yarn.lock", "yarn.lockb", "Cargo.lock"])(
    "keeps %s as it is",
    (tracked) => {
      expect(stagedName(tracked, 10)).toBe(tracked);
    },
  );

  it("looks at the extension of the last path segment only", () => {
    expect(stagedName("dir.docx/readme", 1)).toBe("dir.docx/readme");
  });
});

describe("isArchiveName", () => {
  it.each(["pack.zipx", "a/backup.zip.bak", "OLD.TAR.old", "x.s2", "y.tbz2"])(
    "takes %s for an archive, as gitleaks does",
    (path) => {
      expect(isArchiveName(path)).toBe(true);
    },
  );

  it.each(["src/server.js", "x.zip.d/b.js", "notes.lzma.md", "blobs/x.bin"])(
    "does not take %s for one",
    (path) => {
      expect(isArchiveName(path)).toBe(false);
    },
  );
});

describe("planTargets for an archive-like name", () => {
  it.each([
    ["app.browser.js", "app_browser.js"],
    ["user.zipcode.ts", "user_zipcode.ts"],
    ["build.target.json", "build_target.json"],
    ["pack.tar.gz", "pack_tar_gz"],
    ["PACK.ZIP", "PACK_ZIP"],
    ["notes.tbz2", "notes_tbz2"],
    ["data.lz", "data_lz"],
    [".br", "_br"],
  ])("adds for %s a copy that is not an archive: %s", (name, copy) => {
    expect(planTargets("/tree", `a.zip/${name}`, 1, 7).names).toEqual([
      `a.zip/${name}`,
      `../text/7/a.zip/${copy}`,
    ]);
    expect(isArchiveName(copy)).toBe(false);
  });
});
