#!/usr/bin/env node
// Language policy gate (repo rules): production code is English-only —
// Cyrillic allowed only in detection-domain data files and test fixtures;
// project documentation (*.md in docs/, openspec/, root)
// is Russian prose, except docs/en, the English layer checked by
// tools/docs-en.ts.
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
  /\.test\.tsx?$/,
  /\.spec\.tsx?$/,
];

/** Docs that must be Russian prose. Prompt/config assets are exempt —
 * they are machine-facing, not human documentation. */
const DOC_SCOPE = /^(docs\/|openspec\/|[^/]+\.md$)/;
// README.md is the English front door for international readers; its
// Russian twin README.ru.md stays under the Russian-prose rule.
const DOC_EXEMPT = [/CHANGELOG\.md$/, /LICENSE/, /^README\.md$/];

/** Minimum prose letters before the Russian-share check applies —
 * tiny files (stubs, generated) are skipped. */
const MIN_PROSE_LETTERS = 400;
/** Cyrillic share of prose letters required for a doc to count as Russian.
 * Deliberately low: Russian docs dense with identifiers/paths (tasks.md)
 * drop to ~20%, while a genuinely English doc sits at ~0–2%. */
const MIN_CYRILLIC_SHARE = 0.1;
const PERCENT = 100;
const GIT_BUFFER = 67_108_864;

/** A failed git or file read is a broken checkout, not a language
 * violation: report it as such instead of an unhandled stack. */
const trackedFiles = (() => {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- local dev tool: resolving git via the developer's PATH is intended
    return execFileSync("git", ["ls-files", "-z"], {
      encoding: "utf8",
      maxBuffer: GIT_BUFFER,
    })
      .split("\0")
      .filter((p) => p.length > 0);
  } catch (error) {
    process.stderr.write(
      `lang:check: cannot list tracked files: ${String(error)}\n`,
    );
    process.exit(1);
  }
})();

const isSource = (p: string) => /\.(ts|tsx)$/.test(p);
// docs/en is the English layer: tools/docs-en.ts checks it, so it is exempt here.
const isDoc = (p: string) =>
  p.endsWith(".md") && DOC_SCOPE.test(p) && !p.startsWith("docs/en/");

const failures: string[] = [];

for (const path of trackedFiles) {
  if (!existsSync(path)) continue;
  if (isSource(path)) {
    if (SOURCE_CYRILLIC_WHITELIST.some((re) => re.test(path))) continue;
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (CYRILLIC.test(line)) {
        failures.push(
          `${path}:${i + 1}  cyrillic in source (code is English-only; ` +
            `detection-domain data belongs to whitelisted files)`,
        );
      }
    });
  } else if (isDoc(path)) {
    if (DOC_EXEMPT.some((re) => re.test(path))) continue;
    const prose = readFileSync(path, "utf8")
      .replaceAll(/```[\s\S]*?```/g, " ")
      .replaceAll(/`[^`]*`/g, " ")
      .replaceAll(/https?:\/\/\S+/g, " ");
    const latin = (prose.match(/[A-Za-z]/g) ?? []).length;
    const cyrillic = (prose.match(/[\u0410-\u044F\u0401\u0451]/g) ?? []).length;
    if (
      latin + cyrillic >= MIN_PROSE_LETTERS &&
      cyrillic / (latin + cyrillic) < MIN_CYRILLIC_SHARE
    ) {
      failures.push(
        `${path}  doc is not Russian (cyrillic share ${Math.round(
          (cyrillic / (latin + cyrillic)) * PERCENT,
        )}% < ${MIN_CYRILLIC_SHARE * PERCENT}% of prose)`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error(`lang-check: ${failures.length} violation(s)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `lang-check: ok (${trackedFiles.length} files — code English, docs Russian, docs/en English)`,
);
