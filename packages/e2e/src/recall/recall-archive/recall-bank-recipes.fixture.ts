// Value recipes of the recall bank: every secret-shaped value is assembled at build time.

import type { Rng } from "../recall-metrics/recall-rng.js";
import {
  ALPHA_B32,
  ALPHA_B62,
  ALPHA_B64URL,
  ALPHA_DIGITS,
  ALPHA_HEX,
  ALPHA_PEM,
  BASE62_WIDTH,
  DOMAIN_A,
  DOMAIN_B,
  DOMAIN_C,
  drawUntil,
  githubTokenCrc,
  innValid,
  snilsValid,
  VENDOR_HOST,
  wrongDigits,
} from "./recall-bank-alphabets.fixture.js";
import {
  FEMALE_NAMES,
  FEMALE_SURNAMES,
  initial,
  LATIN_NAMES,
  LATIN_SURNAMES,
  MALE_NAMES,
  MALE_PATRONYMICS,
  MALE_SURNAMES,
  YO_SURNAMES,
} from "./recall-bank-names.fixture.js";

export type Recipe = (r: Rng) => string;

/** How many characters each recipe draws. */
const LENGTH = {
  akiaKey: 16,
  akiaExample: 9,
  githubBody: 30,
  githubFineId: 22,
  githubFineSecret: 59,
  gitlabToken: 20,
  slackId: 12,
  slackSecret: 24,
  jwtSubject: 6,
  jwtSignature: 43,
  urlPassword: 16,
  apiKey: 40,
  basePassword: 14,
  sha256: 64,
  gitSha: 40,
  mailTail: 3,
  userTail: 5,
  passportNumber: 6,
  snils: 11,
  inn: 12,
} as const;

interface DrawRange {
  readonly from: number;
  readonly count: number;
}

/** Numbers that the recipes draw: `count` values, the first is `from`. */
const RANGE = {
  issuedAt: { from: 1_700_000_000, count: 10_000_000 },
  weakYear: { from: 2020, count: 7 },
  apiVersion: { from: 1, count: 3 },
  servicePort: { from: 5000, count: 4000 },
  testPort: { from: 8000, count: 1000 },
  house: { from: 1, count: 80 },
  flat: { from: 1, count: 200 },
  day: { from: 1, count: 28 },
  month: { from: 1, count: 12 },
  birthYear: { from: 1960, count: 40 },
  quarter: { from: 1, count: 4 },
  revenue: { from: 10, count: 80 },
  revenueTenths: { from: 0, count: 10 },
  percent: { from: 5, count: 20 },
  positions: { from: 5, count: 40 },
  tierA: { from: 10, count: 10 },
  tierB: { from: 20, count: 10 },
} as const satisfies Readonly<Record<string, DrawRange>>;

const within = (r: Rng, { from, count }: DrawRange): number => from + r.int(count);

export const fioFull: Recipe = (r) =>
  `${r.pick(MALE_SURNAMES)} ${r.pick(MALE_NAMES)} ${r.pick(MALE_PATRONYMICS)}`;
export const fioSurnameInitials: Recipe = (r) =>
  `${r.pick(MALE_SURNAMES)} ${initial(r.pick(MALE_NAMES))} ${initial(r.pick(MALE_PATRONYMICS))}`;
export const fioInitialsSurname: Recipe = (r) =>
  `${initial(r.pick(MALE_NAMES))} ${initial(r.pick(MALE_PATRONYMICS))} ${r.pick(MALE_SURNAMES)}`;
export const fioHyphen: Recipe = (r) =>
  `${r.pick(FEMALE_SURNAMES)}-${r.pick(FEMALE_SURNAMES)} ${r.pick(FEMALE_NAMES)}`;
export const fioYo: Recipe = (r) => `${r.pick(YO_SURNAMES)} ${r.pick(MALE_NAMES)}`;
export const fioLatin: Recipe = (r) => `${r.pick(LATIN_NAMES)} ${r.pick(LATIN_SURNAMES)}`;

/* ── Credential recipes ── */

const joinParts = (...parts: readonly string[]): string => parts.join("");

export const akia: Recipe = (r) => joinParts("AKIA", r.str(ALPHA_B32, LENGTH.akiaKey));
export const akiaExample: Recipe = (r) =>
  joinParts("AKIA", r.str(ALPHA_B32, LENGTH.akiaExample), "EXAMPLE");
export const githubClassic: Recipe = (r) => {
  const body = r.str(ALPHA_B62, LENGTH.githubBody);
  const real = githubTokenCrc(body);
  const tail = drawUntil(
    () => r.str(ALPHA_B62, BASE62_WIDTH),
    (candidate) => candidate !== real,
  );
  return joinParts("ghp", "_", body, tail);
};
export const githubFine: Recipe = (r) =>
  joinParts(
    "github",
    "_pat_",
    r.str(ALPHA_B62, LENGTH.githubFineId),
    "_",
    r.str(ALPHA_B62, LENGTH.githubFineSecret),
  );
export const gitlabPat: Recipe = (r) =>
  joinParts("glpat", "-", r.str(ALPHA_B62, LENGTH.gitlabToken));
export const slackBot: Recipe = (r) =>
  joinParts(
    "xox",
    "b-",
    r.str(ALPHA_DIGITS, LENGTH.slackId),
    "-",
    r.str(ALPHA_DIGITS, LENGTH.slackId),
    "-",
    r.str(ALPHA_B62, LENGTH.slackSecret),
  );
const b64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");
export const jwt: Recipe = (r) =>
  [
    b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    b64url(
      JSON.stringify({
        sub: `svc-${r.str(ALPHA_DIGITS, LENGTH.jwtSubject)}`,
        iss: "issuer.invalid",
        iat: within(r, RANGE.issuedAt),
      }),
    ),
    r.str(ALPHA_B64URL, LENGTH.jwtSignature),
  ].join(".");
const PEM_BODY_LINES = 4;
const PEM_LINE_WIDTH = 64;
export const pem: Recipe = (r) =>
  [
    ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" "),
    ...Array.from({ length: PEM_BODY_LINES }, () => r.str(ALPHA_PEM, PEM_LINE_WIDTH)),
    ["-----END", "RSA", "PRIVATE", "KEY-----"].join(" "),
  ].join("\n");
export const connString: Recipe = (r) =>
  `postgres://svc_billing:${r.str(ALPHA_B62, LENGTH.urlPassword)}@db.${VENDOR_HOST}:5432/billing`;
export const urlUserPass: Recipe = (r) =>
  `https://deploy:${r.str(ALPHA_B62, LENGTH.urlPassword)}@git.${VENDOR_HOST}/team/app.git`;
export const apiKeyValue: Recipe = (r) => r.str(ALPHA_B62, LENGTH.apiKey);
export const base64Secret: Recipe = (r) =>
  Buffer.from(`db_pass=${r.str(ALPHA_B62, LENGTH.basePassword)}`, "utf8").toString("base64");
const WEAK_WORDS = ["Winter", "Summer", "Spring", "Autumn"];
export const lowEntropyPassword: Recipe = (r) =>
  `${r.pick(WEAK_WORDS)}${String(within(r, RANGE.weakYear))}!`;

/* ── Hard-negative recipes ── */

export const placeholderVar = (): string => joinParts("$", "{DB_PASSWORD}");
export const placeholderMustache = (): string => "{{ api_token }}";
export const placeholderText = (): string => "YOUR_API_KEY";
export const changeMe = (): string => "changeme";
export const sha256Hex: Recipe = (r) => r.str(ALPHA_HEX, LENGTH.sha256);
export const gitSha: Recipe = (r) => r.str(ALPHA_HEX, LENGTH.gitSha);
const UUID_GROUPS = "00000000-0000-0000-0000-000000000000".split("-");
export const uuid: Recipe = (r) =>
  UUID_GROUPS.map((group) => r.str(ALPHA_HEX, group.length)).join("-");
export const testCard = (): string => ["4111", "1111", "1111", "1111"].join(" ");

/* ── Domain recipes (hosts come from CORPUS_DOMAINS or reserved examples) ── */

const SUBS = ["svc", "api", "gw", "portal", "wiki", "build", "vault"];
const sub = (r: Rng): string => r.pick(SUBS);
export const domainUrl: Recipe = (r) =>
  `https://${sub(r)}.${DOMAIN_A}/api/v${String(within(r, RANGE.apiVersion))}`;
export const domainHostPort: Recipe = (r) =>
  `${sub(r)}.${DOMAIN_B}:${String(within(r, RANGE.servicePort))}`;
export const domainDeep: Recipe = (r) => `${sub(r)}.${sub(r)}.${DOMAIN_A}`;
export const domainEmail: Recipe = (r) =>
  `${r.pick(["ops", "svc", "admin"])}${r.str(ALPHA_DIGITS, LENGTH.mailTail)}@${DOMAIN_B}`;
export const domainUpper: Recipe = (r) =>
  `HTTPS://${sub(r).toUpperCase()}.${DOMAIN_A.toUpperCase()}/HOME`;
export const domainTest: Recipe = (r) =>
  `${sub(r)}.${DOMAIN_C}:${String(within(r, RANGE.testPort))}`;
export const domainTestUrl: Recipe = (r) => `http://${sub(r)}.${DOMAIN_C}/health`;
export const domainBoundary: Recipe = (r) => `${r.pick(["not", "my", "x"])}${DOMAIN_A}`;
export const domainPublic: Recipe = (r) =>
  r.pick(["https://www.example.com/docs", "https://docs.example.org/guide"]);

/* ── Personal and corporate recipes ── */

export const phone: Recipe = (r) => `+7 (000) 555-01-${r.str(ALPHA_DIGITS, 2)}`;
export const personalEmail: Recipe = (r) =>
  `user${r.str(ALPHA_DIGITS, LENGTH.userTail)}@${r.pick(["mail.test", "post.invalid", "inbox.example"])}`;
export const passport: Recipe = (r) => `00 00 ${r.str(ALPHA_DIGITS, LENGTH.passportNumber)}`;
const SNILS_GROUPS = /^(\d{3})(\d{3})(\d{3})(\d{2})$/u;
export const snils: Recipe = (r) => {
  const d = wrongDigits(r, LENGTH.snils, snilsValid);
  return d.replace(SNILS_GROUPS, "$1-$2-$3 $4");
};
export const inn: Recipe = (r) => wrongDigits(r, LENGTH.inn, innValid);
const STREETS = ["Тестовая", "Образцовая", "Примерная"];
export const address: Recipe = (r) =>
  `г. Вымышленск, ул. ${r.pick(STREETS)}, д. ${String(within(r, RANGE.house))}, кв. ${String(within(r, RANGE.flat))}`;
export const birthDate: Recipe = (r) =>
  `${String(within(r, RANGE.day)).padStart(2, "0")}.${String(within(r, RANGE.month)).padStart(2, "0")}.${String(within(r, RANGE.birthYear))}`;

const COMPANIES = [
  "Initech Holdings",
  "Globex Systems",
  "Umbrella Logistics",
  "Hooli Partners",
  "Stark Components",
  "Wayne Materials",
];
const CODENAMES = ["Northstar", "Bluebird", "Redwood", "Tidewater"];
const quarter = (r: Rng): string => `Q${String(within(r, RANGE.quarter))} 2027`;
export const csForecast: Recipe = (r) =>
  `Internal revenue forecast for ${quarter(r)}: ${String(within(r, RANGE.revenue))}.${String(within(r, RANGE.revenueTenths))}M with ${String(within(r, RANGE.percent))}% margin`;
export const csAcquisition: Recipe = (r) =>
  `The board approved the acquisition of ${r.pick(COMPANIES)} in ${quarter(r)}, announcement after closing`;
export const csSupplier: Recipe = (r) =>
  `Supplier ${r.pick(COMPANIES)} granted a ${String(within(r, RANGE.percent))}% volume discount on the 2027 contract`;
export const csRestructuring: Recipe = (r) =>
  `Draft restructuring plan: reduce the ${r.pick(["support", "sales", "ops"])} team by ${String(within(r, RANGE.positions))} positions by ${quarter(r)}`;
export const csRoadmap: Recipe = (r) =>
  `Unreleased product ${r.pick(CODENAMES)} ships in ${quarter(r)}, pricing is not announced`;
export const csPricing: Recipe = (r) =>
  `Enterprise discount matrix for ${quarter(r)}: tier A ${String(within(r, RANGE.tierA))}%, tier B ${String(within(r, RANGE.tierB))}%`;
