// One Cyrillic rule for both English-document gates: tools/docs/lang-check.ts
// checks the main layer (*.md in docs/, openspec/, .github/, the root, package
// readmes) and tools/docs/docs-en.ts checks docs/en. Any Cyrillic letter in
// prose is a violation — no length or share thresholds; fenced code blocks,
// inline code spans and *.ru.md copies stay out of the rule.
const CYRILLIC = /[\u0400-\u04FF]/;

/** Blank out fenced-code lines; every line survives so line numbers hold. */
const stripFencedCode = (text: string): string => {
  const { kept } = text.split("\n").reduce(
    (state, line) => {
      if (/^\s*```/.test(line)) return { fenced: !state.fenced, kept: `${state.kept}\n` };
      return {
        fenced: state.fenced,
        kept: `${state.kept}${state.fenced ? "" : line}\n`,
      };
    },
    { fenced: false, kept: "" },
  );
  return kept;
};

/** "path:line" for each line with Cyrillic outside fenced and inline code. */
export const findCyrillic = (files: Readonly<Record<string, string>>): string[] =>
  Object.entries(files).flatMap(([path, text]) =>
    stripFencedCode(text)
      .split("\n")
      .flatMap((line, index) =>
        CYRILLIC.test(line.replaceAll(/`[^`]*`/g, "")) ? [`${path}:${String(index + 1)}`] : [],
      ),
  );
