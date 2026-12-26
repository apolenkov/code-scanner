// Word boundaries of private identifiers where Latin letters meet letters of another script.

import { expect, it } from "vitest";

import { findPrivateIdentifierPositions, redactPrivateIdentifiers } from "./identifier-findings.ts";

it.each([
  ["acme", "acmeый", "<redacted>ый"],
  ["acme", "серверacme", "сервер<redacted>"],
  ["acme", "серверacme-corp", "сервер<redacted>-corp"],
  ["acme-corp", "на acmecorpе", "на <redacted>е"],
  ["café", "caféый", "<redacted>ый"],
  ["café", "серверcafé", "сервер<redacted>"],
  ["café", "CAFÉЫЙ", "<redacted>ЫЙ"],
  ["ромашка", "ромашкаcorp", "<redacted>corp"],
  ["ромашка", "myромашка", "my<redacted>"],
  ["acmeтест", "acmeтест", "<redacted>"],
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
