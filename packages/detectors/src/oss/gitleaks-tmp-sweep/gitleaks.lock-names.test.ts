// gitleaks skips certain file names by name alone, whatever their content:
// every name in the table must be staged under a readable name and the
// finding must map back to the tracked path. Real binary only.

import { describe, expect, it } from "vitest";

import { resolveGitleaksBinary } from "../corp-toml/gitleaks-binary.js";
import { stagedName } from "../gitleaks-stage-archive/gitleaks-stage-names.js";
import { scanGitleaksFiles, secretOn } from "./gitleaks.adapter.fixture.js";

const gitleaksBin = resolveGitleaksBinary();
const KEY_LINE = `aws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;

const NAMES: readonly string[] = [
  "package-lock.json",
  "pnpm-lock.yaml",
  "npm-shrinkwrap.json",
  "deno.lock",
  "yarn.lock",
  "sub/yarn.lock",
  "Pipfile.lock",
  "poetry.lock",
  "gradle.lockfile",
  "gradlew",
  "gradlew.bat",
  "mvnw",
  "mvnw.cmd",
  ".mvn/wrapper/MavenWrapperDownloader.java",
  "go.mod",
  "go.sum",
  "go.work",
  "go.work.sum",
  "foo.go.mod",
  "mygo.sum",
  "pkg/lib.gem",
  "gradle/verification-metadata.xml",
  "verification-metadata.xml/inner.txt",
  "db/Database.refactorlog",
  "db/DatabaseXrefactorlog",
];

const scan = (files: Readonly<Record<string, string | Buffer>>) =>
  scanGitleaksFiles(files, {
    prefix: "codescan-lock-names-",
    ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
  });

const filesFrom = (paths: readonly string[]): Record<string, string> =>
  Object.fromEntries(paths.map((path, index) => [path, `# ${String(index)}\n${KEY_LINE}`]));

describe.runIf(gitleaksBin !== undefined)("gitleaks skipped names", () => {
  it("reads lower-case names and maps findings back", async () => {
    const found = await scan(filesFrom(NAMES));
    NAMES.forEach((path) => {
      expect(found(path), path).toEqual([secretOn(2)]);
      expect(found(stagedName(path, undefined)), path).toEqual([]);
    });
  });

  it("reads upper-case names and maps findings back", async () => {
    const upper = NAMES.map((path) => path.toUpperCase());
    const found = await scan(filesFrom(upper));
    upper.forEach((path) => {
      expect(found(path), path).toEqual([secretOn(2)]);
      expect(found(stagedName(path, undefined)), path).toEqual([]);
    });
  });
});
