// English docs layer gate: docs/en must be English and complete.
// - no Cyrillic outside code in docs/en/**/*.md;
// - docs/en/decisions.md links every file of docs/adr;
// - docs/en/usage.md names every long flag of the CLI help text.
// Run via `pnpm repo:lint` and `pnpm lang:check`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CYRILLIC = /[\u0400-\u04FF]/;
const ADR_FILE = /^\d{4}-.+\.md$/;
const LONG_FLAG = /(?<![\w-])--[a-z][a-z0-9-]*/g;

/** "path:line" for each line with Cyrillic outside fenced and inline code. */
export const findCyrillic = (
  files: Readonly<Record<string, string>>,
): string[] =>
  Object.entries(files).flatMap(([path, text]) => {
    let fenced = false;
    return text.split("\n").flatMap((line, index) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return [];
      }
      const prose = fenced ? "" : line.replaceAll(/`[^`]*`/g, "");
      return CYRILLIC.test(prose) ? [`${path}:${index + 1}`] : [];
    });
  });

/** ADR files that the English decisions page does not link. */
export const findMissingAdrs = (
  adrFiles: readonly string[],
  decisions: string,
): string[] =>
  adrFiles
    .filter((file) => ADR_FILE.test(file))
    .filter((file) => !decisions.includes(`](../adr/${file})`));

/** Long flags of the CLI help text that the English usage page does not name. */
export const findMissingFlags = (help: string, usage: string): string[] => {
  const documented = new Set(usage.match(LONG_FLAG) ?? []);
  return [...new Set(help.match(LONG_FLAG) ?? [])].filter(
    (flag) => !documented.has(flag),
  );
};

/** The CLI help text, read from the source so the gate needs no build. */
export const usageFromSource = (source: string): string => {
  const open = "export const USAGE = `";
  const start = source.indexOf(open);
  const end = start === -1 ? -1 : source.indexOf("`;", start + open.length);
  return end === -1 ? "" : source.slice(start + open.length, end);
};

/** Runs the gate over `root` (default: the current directory); returns the exit code. */
export const main = (root = ".", helpText?: string): number => {
  const dir = join(root, "docs/en");
  if (!existsSync(dir)) {
    console.error("docs-en: docs/en is missing");
    return 1;
  }
  const files = Object.fromEntries(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".md"))
      .map((file) => [
        `docs/en/${file}`,
        readFileSync(join(dir, file), "utf8"),
      ]),
  );
  const read = (name: string): string => files[`docs/en/${name}`] ?? "";
  const cyrillic = findCyrillic(files);
  const adrs = findMissingAdrs(
    readdirSync(join(root, "docs/adr")),
    read("decisions.md"),
  );
  const help =
    helpText ??
    usageFromSource(readFileSync(join(root, "apps/cli/src/args.ts"), "utf8"));
  if (help === "") {
    console.error("docs-en: USAGE not found in apps/cli/src/args.ts");
    return 1;
  }
  const flags = findMissingFlags(help, read("usage.md"));
  for (const where of cyrillic)
    console.error(`cyrillic in English docs: ${where}`);
  for (const file of adrs)
    console.error(`decision not listed: docs/adr/${file}`);
  for (const flag of flags) console.error(`flag not documented: ${flag}`);
  if (cyrillic.length + adrs.length + flags.length > 0) return 1;
  console.log(`docs-en: ok (${Object.keys(files).length} files)`);
  return 0;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = main();
  if (code !== 0) process.exit(code);
}
