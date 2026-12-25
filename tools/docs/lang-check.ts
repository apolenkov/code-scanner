#!/usr/bin/env node
// Language policy gate (repo rules): production code is English-only —
// Cyrillic allowed only in detection-domain data files and test fixtures;
// project documentation (*.md in docs/, openspec/, .github/, the root, plus
// the apps/ and packages/ readmes) is English prose, except *.ru.md (the
// Russian copies next to their English originals) and docs/en, the English
// layer checked by tools/docs/docs-en.ts.
//
// The translation of the Russian layer ships in parts, so NOT_TRANSLATED
// lists the paths still waiting. The list only shrinks: dropping a path
// back in, or leaving a path that is already English, is an error.
//
// Run via `pnpm lang:check` (also part of `pnpm repo:lint`).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const CYRILLIC = /[\u0410-\u044F\u0401\u0451]/;

/** Detection-domain data: Russian strings ARE the payload (FIO
 * dictionaries, marker lists, regex patterns). Tests carry fixtures. */
const SOURCE_CYRILLIC_WHITELIST = [
  // Anchored to a whole file name: an unrelated path that merely ends with
  // the same suffix must not be exempted.
  /(^|\/)fio-rules\.ts$/,
  /(^|\/)fio\.worker\.ts$/,
  /(^|\/)corp-toml\.ts$/,
  /(^|\/)build-corpus\.ts$/, // e2e corpus generator — FIO fixtures are the payload
  /(^|\/)e2e-harness\.ts$/, // e2e harness — asserts on Cyrillic fixture content
  /(^|\/)recall-bank(-[a-z]+)*\.fixture\.ts$/, // recall corpus descriptors — Cyrillic names and markers are the payload
  /(^|\/)agw\.client\.fixture\.ts$/, // agw client test data — Cyrillic payload moved out of the tests
  /(^|\/)pi\.detector\.fixture\.ts$/, // pi detector test data — Cyrillic names are the payload
  /(^|\/)ui-api\.fixture\.ts$/, // UI API test data — masked Cyrillic name is the payload
  /(^|\/)(scan-lifecycle-scenarios|ui-service-harness|read-api-history|fusion-findings|detector-fixtures)\.fixture\.ts$/, // scan test data — Cyrillic names are the payload
  /\.test\.tsx?$/,
  /\.spec\.tsx?$/,
];

/** Docs must be English prose. Prompt/config assets are exempt — they are
 * machine-facing, not human documentation. Package readmes are matched at the
 * package root only: readmes inside fixtures (examples/) stay data. */
const DOC_SCOPE = /^(docs\/|openspec\/|\.github\/|[^/]+\.md$|(apps|packages)\/[^/]+\/readme\.md$)/;
// README.md is the English front door for international readers; its Russian
// twin README.ru.md (and any other *.ru.md copy) stays Russian on purpose.
const DOC_EXEMPT = [/\.ru\.md$/];

/** Path prefixes whose docs are still untranslated while the translation
 * ships in parts. The list only shrinks: delete a prefix as soon as its
 * files are English, and a listed file found in English fails the gate. */
const NOT_TRANSLATED = [
  "openspec/specs/github-workflows/spec.md",
  "openspec/specs/repository-checks/spec.md",
];

/** Minimum prose letters before the language-share check applies —
 * tiny files (stubs, generated) are skipped. */
const MIN_PROSE_LETTERS = 400;
/** Cyrillic share of prose letters that counts as Russian prose.
 * Deliberately low: English docs dense with identifiers/paths sit at ~0–2%,
 * while genuinely Russian docs drop to ~20% at the lowest. */
const MIN_CYRILLIC_SHARE = 0.1;
const PERCENT = 100;
const GIT_BUFFER = 67_108_864;

/** A failed git or file read is a broken checkout, not a language
 * violation: report it as such instead of an unhandled stack. */
const listTrackedFiles = (): readonly string[] => {
  try {
    return execFileSync("git", ["ls-files", "-z"], {
      encoding: "utf8",
      maxBuffer: GIT_BUFFER,
    })
      .split("\0")
      .filter((p) => p.length > 0);
  } catch (error) {
    process.stderr.write(`lang:check: cannot list tracked files: ${String(error)}\n`);
    process.exit(1);
  }
};

const trackedFiles = listTrackedFiles();

const isSource = (p: string): boolean => /\.(ts|tsx)$/.test(p);
// docs/en is the English layer: tools/docs/docs-en.ts checks it, so it is exempt here.
const isDoc = (p: string): boolean =>
  p.endsWith(".md") && DOC_SCOPE.test(p) && !p.startsWith("docs/en/");

const sourceViolations = (path: string): readonly string[] => {
  if (SOURCE_CYRILLIC_WHITELIST.some((re) => re.test(path))) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, index) =>
      CYRILLIC.test(line)
        ? [
            `${path}:${String(index + 1)}  cyrillic in source (code is English-only; ` +
              `detection-domain data belongs to whitelisted files)`,
          ]
        : [],
    );
};

const letterCounts = (prose: string): { latin: number; cyrillic: number } => ({
  latin: (prose.match(/[A-Za-z]/g) ?? []).length,
  cyrillic: (prose.match(/[\u0410-\u044F\u0401\u0451]/g) ?? []).length,
});

const proseOf = (path: string): string =>
  readFileSync(path, "utf8")
    .replaceAll(/```[\s\S]*?```/g, " ")
    .replaceAll(/`[^`]*`/g, " ")
    .replaceAll(/https?:\/\/\S+/g, " ");

const isListedUntranslated = (path: string): boolean =>
  NOT_TRANSLATED.some((prefix) => path.startsWith(prefix));

const docViolations = (path: string): readonly string[] => {
  if (DOC_EXEMPT.some((re) => re.test(path))) return [];
  const { latin, cyrillic } = letterCounts(proseOf(path));
  const total = latin + cyrillic;
  if (isListedUntranslated(path)) {
    if (total < MIN_PROSE_LETTERS || cyrillic / total < MIN_CYRILLIC_SHARE) {
      return [`${path}  doc is already English — remove it from the NOT_TRANSLATED list`];
    }
    return [];
  }
  if (total < MIN_PROSE_LETTERS || cyrillic / total < MIN_CYRILLIC_SHARE) return [];
  const share = Math.round((cyrillic / total) * PERCENT);
  return [
    `${path}  doc is not English (cyrillic share ${String(share)}% ≥ ${String(MIN_CYRILLIC_SHARE * PERCENT)}% of prose)`,
  ];
};

const violationsFor = (path: string): readonly string[] => {
  if (isSource(path)) return sourceViolations(path);
  if (isDoc(path)) return docViolations(path);
  return [];
};

const failures = trackedFiles.filter((path) => existsSync(path)).flatMap(violationsFor);

if (failures.length > 0) {
  console.error(`lang-check: ${String(failures.length)} violation(s)`);
  failures.forEach((failure) => {
    console.error(`  ${failure}`);
  });
  process.exit(1);
}
console.log(
  `lang-check: ok (${String(trackedFiles.length)} files — code English, docs English,` +
    ` ${String(NOT_TRANSLATED.length)} path(s) awaiting translation, docs/en English)`,
);
