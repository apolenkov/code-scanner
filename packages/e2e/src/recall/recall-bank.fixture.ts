// Descriptor bank of the recall corpus (OpenSpec capability recall-corpus).
// The bank holds recipes, never ready values: every secret-shaped value is
// assembled from a prefix, an alphabet and a length with the seeded PRNG when
// the corpus is built, so the repository sources carry no literal that the
// repository's own gitleaks (`gitleaks dir .` / `gitleaks git .`) could match.
// Cyrillic is the payload here (names, markers, addresses for the FIO and
// marker rules), hence this file is on the lang-check whitelist.
//
// Everything is synthetic: reserved hosts only (*.example, *.invalid, *.test),
// INN/SNILS with a wrong checksum, a fictional phone prefix, a GitHub token
// with a wrong CRC, names from a pool of the most frequent surnames.

import {
  CLEAN_FILES,
  HARD_NEG_FILES,
  SOLO_FILES,
} from "./recall-bank-coverage.fixture.js";
import type { FileSpec } from "./recall-bank-formats.fixture.js";
import {
  AXIS_FILES,
  CREDENTIAL_FILES,
  DOMAIN_FILES,
  MARKER_FILES,
  NAME_FILES,
} from "./recall-bank-specs.fixture.js";
export {
  CORPUS_DOMAINS,
  githubTokenCrc,
  innValid,
  snilsValid,
} from "./recall-bank-alphabets.fixture.js";
export type {
  CaseSpec,
  FileLayout,
  FileSpec,
  FormatSpec,
} from "./recall-bank-formats.fixture.js";
/** @public */
export type { FormatName } from "./recall-bank-formats.fixture.js";
export {
  FILLER_KEYS,
  FILLER_VALUES,
  FORMATS,
} from "./recall-bank-formats.fixture.js";
export {
  FIRST_NAMES,
  PATRONYMICS,
  SURNAMES,
} from "./recall-bank-names.fixture.js";

export const FILE_SPECS: readonly FileSpec[] = [
  ...CREDENTIAL_FILES,
  ...DOMAIN_FILES,
  ...MARKER_FILES,
  ...NAME_FILES,
  ...AXIS_FILES,
  ...SOLO_FILES,
  ...HARD_NEG_FILES,
  ...CLEAN_FILES,
];
