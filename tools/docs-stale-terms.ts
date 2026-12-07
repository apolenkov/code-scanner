// Doc-staleness gate: user-facing markdown must not explain removed features.
// A term from docs/removed-terms.txt is allowed only in a paragraph that also
// cites an ADR. Run via `pnpm docs:stale` (part of `pnpm repo:lint`).
// Broken links, including anchors, are lychee's job (`pnpm docs:links`).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TERMS_FILE = "docs/removed-terms.txt";

export const parseTerms = (text: string): RegExp[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"))
    .map((l) => new RegExp(l, "i"));

/** Returns "path:line term" for every paragraph that names a removed term without citing an ADR. */
export const findStale = (
  files: Readonly<Record<string, string>>,
  terms: readonly RegExp[],
): string[] =>
  Object.entries(files).flatMap(([path, text]) => {
    let line = 1;
    return text.split(/\n\s*\n/).flatMap((para) => {
      const start = line;
      line += para.split("\n").length + 1;
      const hit = terms.find((t) => t.test(para));
      return hit && !/ADR/.test(para)
        ? [`${path}:${start}  ${hit.source}`]
        : [];
    });
  });

/** Runs the gate over `root` (default: the current directory); returns the exit code. */
export const main = (root = "."): number => {
  const tracked = [".", "docs", "docs/en"]
    .filter((d) => existsSync(join(root, d)))
    .flatMap((d) =>
      readdirSync(join(root, d), {
        recursive: d === "docs/en",
        encoding: "utf8",
      })
        .map((f) => f.replaceAll("\\", "/"))
        .filter((f) => f.endsWith(".md"))
        .map((f) => (d === "." ? f : `${d}/${f}`)),
    );
  const files = Object.fromEntries(
    tracked.map((p) => [p, readFileSync(join(root, p), "utf8")]),
  );
  const stale = findStale(
    files,
    parseTerms(readFileSync(join(root, TERMS_FILE), "utf8")),
  );
  for (const s of stale) console.error(`removed term without ADR: ${s}`);
  if (stale.length > 0) return 1;
  console.log(`docs-stale-terms: ok (${tracked.length} files)`);
  return 0;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = main();
  if (code !== 0) process.exit(code);
}
