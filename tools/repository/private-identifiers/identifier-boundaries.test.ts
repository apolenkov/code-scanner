// Word boundaries of private identifiers where Latin letters meet letters of another script.

import { expect, it } from "vitest";

import { findPrivateIdentifierPositions, redactPrivateIdentifiers } from "./identifier-findings.ts";

it.each([
  ["acme", "acmeый", "<redacted>ый"],
  ["acme", "ACMEый", "<redacted>ый"],
  ["acme", "docs(acmeый)", "docs(<redacted>ый)"],
  ["acme", "серверacme", "сервер<redacted>"],
  ["acme", "серверacme-corp", "сервер<redacted>-corp"],
  ["acme-corp", "на acmecorpе", "на <redacted>е"],
  ["café", "caféый", "<redacted>ый"],
  ["café", "серверcafé", "сервер<redacted>"],
  ["café", "CAFÉЫЙ", "<redacted>ЫЙ"],
  ["ромашка", "ромашкаcorp", "<redacted>corp"],
  ["ромашка", "myромашка", "my<redacted>"],
  ["acmeтест", "acmeтест", "<redacted>"],
  ["srv01", "на srv01е", "на <redacted>е"],
  ["acme-24", "к acme-24му", "к <redacted>му"],
  ["1acme", "сервер1acme", "сервер<redacted>"],
  ["1c", "docs/сервер1c/notes.md", "docs/сервер<redacted>/notes.md"],
  ["fixture1", "fixture1ый", "<redacted>ый"],
  ["123", "сервер123", "сервер<redacted>"],
  ["1a", "й1-a", "й<redacted>"],
])(
  "finds and redacts the name %s glued to letters of another script in %s",
  (name, text, redacted) => {
    expect(findPrivateIdentifierPositions(text, [name])).toEqual([1]);
    expect(redactPrivateIdentifiers(text, [name])).toBe(redacted);
  },
);

it.each([
  ["caf", "café"],
  ["ber", "über"],
  ["sum", "résumé"],
  ["na", "naïve"],
  ["acme", "acme1ый"],
  ["acme", "1acme"],
  ["ромашка", "ромашка1"],
  ["01", "srv01е"],
  ["ромаш", "ромашка"],
])("leaves %s alone inside the word %s", (name, word) => {
  expect(findPrivateIdentifierPositions(word, [name])).toEqual([]);
  expect(redactPrivateIdentifiers(word, [name])).toBe(word);
});

it("keeps Latin word boundaries and reports a name once", () => {
  expect(findPrivateIdentifierPositions("acmeologyый", ["acme"])).toEqual([]);
  expect(findPrivateIdentifierPositions("acme acmeый", ["acme"])).toEqual([1]);
  expect(redactPrivateIdentifiers("acme/acmeый", ["acme"])).toBe("<redacted>/<redacted>ый");
});

it.each(["acmeology", "preacme", "preacmeый", "серверacmeology", "acронимы"])(
  "leaves the ordinary word %s alone",
  (word) => {
    expect(findPrivateIdentifierPositions(word, ["acme"])).toEqual([]);
    expect(redactPrivateIdentifiers(word, ["acme"])).toBe(word);
  },
);

it("finds and redacts both names separated by a single non-Latin letter", () => {
  const identifiers = ["acme", "corp"];
  expect(findPrivateIdentifierPositions("acmeйcorp", identifiers)).toEqual([1, 2]);
  expect(redactPrivateIdentifiers("acmeйcorp", identifiers)).toBe("<redacted>й<redacted>");
});
