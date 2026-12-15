import { describe, expect, it } from "vitest";

import { isArchiveName, planTargets, stagedName } from "./gitleaks-stage-names.js";

const MIB = 1024 * 1024;

const stagedname_t1 = (): void => {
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
};

const stagedname_t2 = (): void => {
  it.each(["bin", "pdb", "gltf", "svg"])("stages a small .%s under a text name", (extension) => {
    expect(stagedName(`blobs/x.${extension}`, MIB)).toBe(`blobs/x.${extension}.codescan.txt`);
  });
};

const stagedname_t3 = (): void => {
  it("keeps a .bin over 1 MiB, images, fonts and plain names as they are", () => {
    expect(stagedName("blobs/x.bin", MIB + 1)).toBe("blobs/x.bin");
    // .dll: every real one starts with an `MZ` signature that gitleaks skips.
    ["a.png", "a.woff", "a.ttf", "a.pdf", "a.exe", "a.dll", "a.apk", "a.ts"].forEach((path) => {
      expect(stagedName(path, 1)).toBe(path);
    });
    expect(stagedName("noext", 1)).toBe("noext");
  });
};

const stagedname_t4 = (): void => {
  it("decides the text rename by name alone while the size is unknown", () => {
    expect(stagedName("x.bin", undefined)).toBe("x.bin.codescan.txt");
  });
};

const SKIPPED_NAMES = [
  ["package-lock.json", "package-lock.json.codescan.txt"],
  ["sub/package-lock.json", "sub/package-lock.json.codescan.txt"],
  ["pnpm-lock.yaml", "pnpm-lock.yaml.codescan.txt"],
  ["sub/pnpm-lock.yaml", "sub/pnpm-lock.yaml.codescan.txt"],
  ["npm-shrinkwrap.json", "npm-shrinkwrap.json.codescan.txt"],
  ["sub/npm-shrinkwrap.json", "sub/npm-shrinkwrap.json.codescan.txt"],
  ["deno.lock", "deno.lock.codescan.txt"],
  ["sub/deno.lock", "sub/deno.lock.codescan.txt"],
  ["yarn.lock", "yarn.lock.codescan.txt"],
  ["sub/yarn.lock", "sub/yarn.lock.codescan.txt"],
  ["Pipfile.lock", "Pipfile.lock.codescan.txt"],
  ["sub/Pipfile.lock", "sub/Pipfile.lock.codescan.txt"],
  ["poetry.lock", "poetry.lock.codescan.txt"],
  ["sub/poetry.lock", "sub/poetry.lock.codescan.txt"],
  ["gradle.lockfile", "gradle.lockfile.codescan.txt"],
  ["gradle/gradle.lockfile", "gradle/gradle.lockfile.codescan.txt"],
  ["gradlew", "gradlew.codescan.txt"],
  ["sub/gradlew", "sub/gradlew.codescan.txt"],
  ["gradlew.bat", "gradlew.bat.codescan.txt"],
  ["sub/gradlew.bat", "sub/gradlew.bat.codescan.txt"],
  ["mvnw", "mvnw.codescan.txt"],
  ["sub/mvnw", "sub/mvnw.codescan.txt"],
  ["mvnw.cmd", "mvnw.cmd.codescan.txt"],
  ["sub/mvnw.cmd", "sub/mvnw.cmd.codescan.txt"],
  [
    ".mvn/wrapper/MavenWrapperDownloader.java",
    ".mvn/wrapper/MavenWrapperDownloader.java.codescan.txt",
  ],
  [
    "a/.mvn/wrapper/MavenWrapperDownloader.java",
    "a/.mvn/wrapper/MavenWrapperDownloader.java.codescan.txt",
  ],
  ["go.mod", "go.mod.codescan.txt"],
  ["a/b/go.mod", "a/b/go.mod.codescan.txt"],
  ["go.sum", "go.sum.codescan.txt"],
  ["a/b/go.sum", "a/b/go.sum.codescan.txt"],
  ["go.work", "go.work.codescan.txt"],
  ["a/b/go.work", "a/b/go.work.codescan.txt"],
  ["go.work.sum", "go.work.sum.codescan.txt"],
  ["a/b/go.work.sum", "a/b/go.work.sum.codescan.txt"],
  ["foo.go.mod", "foo.go.mod.codescan.txt"],
  ["mygo.sum", "mygo.sum.codescan.txt"],
  ["pkg/lib.gem", "pkg/lib.gem.codescan.txt"],
  ["YARN.LOCK", "YARN.LOCK.codescan.txt"],
  ["a/YARN.LOCK", "a/YARN.LOCK.codescan.txt"],
  ["Package-Lock.json", "Package-Lock.json.codescan.txt"],
  ["GRADLEW.BAT", "GRADLEW.BAT.codescan.txt"],
  ["X.GEM", "X.GEM.codescan.txt"],
] as const;

const stagedname_t5 = (): void => {
  it.each(SKIPPED_NAMES)(
    "stages the gitleaks-skipped name %s as %s in any case and directory",
    (tracked, staged) => {
      expect(stagedName(tracked, 10)).toBe(staged);
    },
  );
};

const stagedname_t6 = (): void => {
  it.each([
    ["a/verification-metadata.xml", "a/verification-metadata.codescan.xml"],
    ["verification-metadata.xml.bak", "verification-metadata.codescan.xml.bak"],
    ["verification-metadata.xml/inner.txt", "verification-metadata.codescan.xml/inner.txt"],
    ["Database.refactorlog", "Database.codescan.refactorlog"],
    ["DatabaseXrefactorlog", "Database.codescanXrefactorlog"],
    ["db/Database.refactorlog", "db/Database.codescan.refactorlog"],
    ["database.refactorlog", "database.codescan.refactorlog"],
    ["VERIFICATION-METADATA.XML", "VERIFICATION-METADATA.codescan.XML"],
  ])("puts .codescan inside the anywhere-in-path name %s: %s", (tracked, staged) => {
    expect(stagedName(tracked, 10)).toBe(staged);
  });
};

const stagedname_t7 = (): void => {
  it("stages yarn.lock by name up to 1 MiB", () => {
    expect(stagedName("yarn.lock", MIB)).toBe("yarn.lock.codescan.txt");
    expect(stagedName("yarn.lock", undefined)).toBe("yarn.lock.codescan.txt");
  });
};

const stagedname_t8 = (): void => {
  it("keeps every name-skipped file over 1 MiB as it is", () => {
    expect(stagedName("go.mod", MIB)).toBe("go.mod.codescan.txt");
    [
      "go.mod",
      "a/b/go.sum",
      "yarn.lock",
      "sub/pnpm-lock.yaml",
      "gradlew",
      "pkg/lib.gem",
      "a/verification-metadata.xml",
      "db/Database.refactorlog",
    ].forEach((path) => {
      expect(stagedName(path, MIB + 1)).toBe(path);
    });
  });
};

const stagedname_t9 = (): void => {
  it.each([
    "yarn.lock.bak",
    "my-yarn.lock",
    "yarn.lockb",
    "Cargo.lock",
    "go.modx",
    "go.sum.txt",
    "gradlew.sh",
    "mvnw.sh",
    "x.gem.txt",
    "x.mvn/wrapper/MavenWrapperDownloader.java",
    ".mvn/wrapper/Other.java",
    "verification-metadata.json",
    "Database.txt",
  ])("keeps %s as it is", (tracked) => {
    expect(stagedName(tracked, 10)).toBe(tracked);
  });
};

const stagedname_t10 = (): void => {
  it("looks at the extension of the last path segment only", () => {
    expect(stagedName("dir.docx/readme", 1)).toBe("dir.docx/readme");
  });
};

describe("stagedName", () => {
  stagedname_t1();
  stagedname_t2();
  stagedname_t3();
  stagedname_t4();
  stagedname_t5();
  stagedname_t6();
  stagedname_t7();
  stagedname_t8();
  stagedname_t9();
  stagedname_t10();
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
    expect(
      planTargets({ treeRoot: "/tree", trackedPath: `a.zip/${name}`, size: 1, index: 7 }).names,
    ).toEqual([`a.zip/${name}`, `../text/7/a.zip/${copy}`]);
    expect(isArchiveName(copy)).toBe(false);
  });
});
