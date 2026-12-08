// gitleaks reads a file whose name carries an archive extension only as an
// archive. A plain text under such a name must still be read, and a real
// compressed file must reach it byte for byte. Real binary only.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "./corp-toml.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";

const gitleaksBin = resolveGitleaksBinary();
const KEY_LINE = `aws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;
/** "конфиденциально" in cp1251. */
const CP1251_MARKER = Buffer.from("eaeeedf4e8e4e5edf6e8e0ebfcedee0a", "hex");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const scan = async (
  files: Readonly<Record<string, string | Buffer>>,
  maxFileBytes?: number,
) => {
  const repo = mkdtempSync(join(tmpdir(), "codescan-names-"));
  roots.push(repo);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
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

describe.runIf(gitleaksBin !== undefined)(
  "gitleaks over names that look like archives",
  () => {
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

    it("gives the text copy the decoded cp1251 text", async () => {
      const found = await scan({
        "app.browser.js": Buffer.concat([CP1251_MARKER, Buffer.from(KEY_LINE)]),
      });
      expect(found("app.browser.js")).toEqual(
        expect.arrayContaining([
          { kind: "confidentiality-marker", startLine: 1 },
          secretOn(2),
        ]),
      );
    });

    it("reads a text over the size cap", async () => {
      const found = await scan(
        { "app.browser.js": `${"// filler\n".repeat(20)}${KEY_LINE}` },
        64,
      );
      expect(found("app.browser.js")).toEqual([secretOn(21)]);
    });

    it("finds the key in both files of one text", async () => {
      const found = await scan({
        "app.browser.js": KEY_LINE,
        "server.js": KEY_LINE,
      });
      expect(found("app.browser.js")).toEqual([secretOn(1)]);
      expect(found("server.js")).toEqual([secretOn(1)]);
    });

    it("opens a compressed file that has no zero byte", async () => {
      const packed = brotliCompressSync(
        Buffer.from(`${KEY_LINE}${"padding line for the stream\n".repeat(40)}`),
      );
      expect(packed.includes(0)).toBe(false);
      const found = await scan({ "bundle.br": packed });
      expect(found("bundle.br")).toEqual([secretOn(1)]);
    });
  },
);
