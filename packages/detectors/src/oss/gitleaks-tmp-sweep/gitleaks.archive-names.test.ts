// gitleaks reads a file whose name carries an archive extension only as an
// archive. A plain text under such a name must still be read, and a real
// compressed file must reach it byte for byte. Real binary only.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { describe, expect, it, onTestFinished } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "../corp-toml/corp-toml.js";
import { resolveGitleaksBinary } from "../corp-toml/gitleaks-binary.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";

const gitleaksBin = resolveGitleaksBinary();
const KEY_LINE = `aws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;
/** "конфиденциально" in cp1251. */
const CP1251_MARKER = Buffer.from("eaeeedf4e8e4e5edf6e8e0ebfcedee0a", "hex");

const scan = async (files: Readonly<Record<string, string | Buffer>>, maxFileBytes?: number) => {
  const repo = mkdtempSync(join(tmpdir(), "codescan-names-"));
  onTestFinished(() => {
    rmSync(repo, { recursive: true, force: true });
  });
  Object.entries(files).forEach(([path, content]) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  });
  const result = await runGitleaksScan({
    repoRoot: repo,
    configToml: buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    trackedPaths: new Set(Object.keys(files)),
    ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
    ...(maxFileBytes === undefined ? {} : { maxFileBytes }),
  });
  if (!result.ok) throw new Error(result.code);
  return (path: string) =>
    (result.byFile.get(path) ?? []).map(({ kind, startLine }) => ({
      kind,
      startLine,
    }));
};

const secretOn = (startLine: number) => ({
  kind: "credential-secret",
  startLine,
});

const archiveNameTest1 = (): void => {
  it.each([
    "src/app.browser.js",
    "user.zipcode.ts",
    "build.target.json",
    "logo.zip.svg",
    "x.tar.docx",
    "notes.gz",
  ])("reads the plain text of %s", async (path) => {
    const found = await scan({ [path]: KEY_LINE });
    expect(found(path)).toEqual([secretOn(1)]);
  });
};

const archiveNameTest2 = (): void => {
  it("gives the text copy the decoded cp1251 text", async () => {
    const found = await scan({
      "app.browser.js": Buffer.concat([CP1251_MARKER, Buffer.from(KEY_LINE)]),
    });
    expect(found("app.browser.js")).toEqual(
      expect.arrayContaining([{ kind: "confidentiality-marker", startLine: 1 }, secretOn(2)]),
    );
  });
};

const archiveNameTest3 = (): void => {
  it("reads a text over the size cap", async () => {
    const found = await scan({ "app.browser.js": `${"// filler\n".repeat(20)}${KEY_LINE}` }, 64);
    expect(found("app.browser.js")).toEqual([secretOn(21)]);
  });
};

const archiveNameTest4 = (): void => {
  it("finds the key in both files of one text", async () => {
    const found = await scan({
      "app.browser.js": KEY_LINE,
      "server.js": KEY_LINE,
    });
    expect(found("app.browser.js")).toEqual([secretOn(1)]);
    expect(found("server.js")).toEqual([secretOn(1)]);
  });
};

const archiveNameTest5 = (): void => {
  it("opens a compressed file that has no zero byte", async () => {
    const packed = brotliCompressSync(
      Buffer.from(`${KEY_LINE}${"padding line for the stream\n".repeat(40)}`),
    );
    expect(packed.includes(0)).toBe(false);
    const found = await scan({ "bundle.br": packed });
    expect(found("bundle.br")).toEqual([secretOn(1)]);
  });
};

describe.runIf(gitleaksBin !== undefined)("gitleaks over names that look like archives", () => {
  archiveNameTest1();
  archiveNameTest2();
  archiveNameTest3();
  archiveNameTest4();
  archiveNameTest5();
});
