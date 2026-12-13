// Case builders and marker phrases shared by the file specs.

import type { FindingKind } from "@codescan/core";

import type {
  CasePlacement,
  CaseSpec,
  Mode,
} from "./recall-bank-formats.fixture.js";
import { BOTH, NONE } from "./recall-bank-formats.fixture.js";
import type { Recipe } from "./recall-bank-recipes.fixture.js";
import type { ExpectedStream, RecallEncoding } from "./recall-types.js";

/* ── Case constructors ── */

export const K_CRED: FindingKind = "credential-secret";
export const K_DOMAIN: FindingKind = "internal-domain";
export const K_MARKER: FindingKind = "confidentiality-marker";
export const K_NAME: FindingKind = "person-name";
export const K_PERSONAL: FindingKind = "personal-data";
export const K_CORP: FindingKind = "corporate-sensitive";
export const M_ASSIGN: Mode = "assign";
export const M_PROSE: Mode = "prose";
export const M_COMMENT: Mode = "comment";
export const F_AWS_AKIA = "aws-akia";
export const F_API_KEY_ASSIGN = "api-key-assign";
export const F_GITHUB_PAT_CLASSIC = "github-pat-classic";
export const F_URL_USERPASS = "url-userpass";
export const F_GITHUB_PAT_FINE = "github-pat-fine";
export const F_PEM_PRIVATE_KEY = "pem-private-key";
export const F_MARKER_RU = "marker-ru";
export const F_MARKER_EN = "marker-en";
export const F_FIO_FULL = "fio-full";
export const F_FIO_SURNAME_INITIALS = "fio-surname-initials";
export const F_FIO_INITIALS_SURNAME = "fio-initials-surname";
export const F_FIO_YO = "fio-yo";
export const F_FIO_LATIN = "fio-latin";
export const F_AWS_EXAMPLE_SUFFIX = "aws-example-suffix";
export const F_DOMAIN_BOUNDARY = "domain-boundary";
export const ENC_WINDOWS: RecallEncoding = "utf8-bom-crlf";

interface CaseOptions {
  readonly key?: string;
  readonly template?: string;
  readonly placement?: CasePlacement;
  readonly knownGap?: string;
}

export const mk = (
  family: string,
  kind: FindingKind,
  expectedBy: readonly ExpectedStream[],
  value: string | Recipe,
  mode: Mode,
  options: CaseOptions = {},
): CaseSpec => ({ family, kind, expectedBy, value, mode, ...options });

export const cred = (
  family: string,
  value: string | Recipe,
  key: string,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_CRED, expectedBy, value, M_ASSIGN, { key });
export const credBlock = (
  family: string,
  value: Recipe,
  key: string,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_CRED, expectedBy, value, "block", { key });
export const hardNeg = (
  family: string,
  kind: FindingKind,
  value: string | Recipe,
  mode: Mode,
  options: CaseOptions = {},
): CaseSpec => mk(family, kind, NONE, value, mode, options);
export const domain = (
  family: string,
  value: Recipe,
  template: string,
): CaseSpec => mk(family, K_DOMAIN, BOTH, value, M_PROSE, { template });
export const marker = (
  family: string,
  text: string,
  placement: CasePlacement,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec =>
  mk(family, K_MARKER, expectedBy, text, M_COMMENT, {
    placement,
  });
export const fio = (
  family: string,
  value: Recipe,
  template = "Maintainer: {v}",
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_NAME, expectedBy, value, M_PROSE, { template });

export const MARKER_RU = "Коммерческая тайна";
export const MARKER_RU_LONG = "Коммерческая тайна и охраняемая законом";
export const MARKER_RU_UPPER = "КОНФИДЕНЦИАЛЬНО";
export const MARKER_RU_STRICT_SPACED = "Строго  конфиденциально";
export const MARKER_RU_INTERNAL = "Для внутреннего использования";
export const MARKER_RU_OFFICIAL = "Для служебного пользования";
export const MARKER_EN_UPPER = "INTERNAL USE ONLY";
export const MARKER_EN_SPACED = "Do   Not   Distribute";
export const MARKER_EN_PROPRIETARY = "Proprietary and Confidential";
export const MARKER_EN_SECRET = "Trade Secret";
