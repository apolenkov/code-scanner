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

export const akia: Recipe = (r) => joinParts("AKIA", r.str(ALPHA_B32, 16));
export const akiaExample: Recipe = (r) => joinParts("AKIA", r.str(ALPHA_B32, 9), "EXAMPLE");
export const githubClassic: Recipe = (r) => {
  const body = r.str(ALPHA_B62, 30);
  const real = githubTokenCrc(body);
  const tail = drawUntil(
    () => r.str(ALPHA_B62, BASE62_WIDTH),
    (candidate) => candidate !== real,
  );
  return joinParts("ghp", "_", body, tail);
};
export const githubFine: Recipe = (r) =>
  joinParts("github", "_pat_", r.str(ALPHA_B62, 22), "_", r.str(ALPHA_B62, 59));
export const gitlabPat: Recipe = (r) => joinParts("glpat", "-", r.str(ALPHA_B62, 20));
export const slackBot: Recipe = (r) =>
  joinParts(
    "xox",
    "b-",
    r.str(ALPHA_DIGITS, 12),
    "-",
    r.str(ALPHA_DIGITS, 12),
    "-",
    r.str(ALPHA_B62, 24),
  );
const b64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");
export const jwt: Recipe = (r) =>
  [
    b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    b64url(
      JSON.stringify({
        sub: `svc-${r.str(ALPHA_DIGITS, 6)}`,
        iss: "issuer.invalid",
        iat: 1_700_000_000 + r.int(10_000_000),
      }),
    ),
    r.str(ALPHA_B64URL, 43),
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
  `postgres://svc_billing:${r.str(ALPHA_B62, 16)}@db.${VENDOR_HOST}:5432/billing`;
export const urlUserPass: Recipe = (r) =>
  `https://deploy:${r.str(ALPHA_B62, 16)}@git.${VENDOR_HOST}/team/app.git`;
export const apiKeyValue: Recipe = (r) => r.str(ALPHA_B62, 40);
export const base64Secret: Recipe = (r) =>
  Buffer.from(`db_pass=${r.str(ALPHA_B62, 14)}`, "utf8").toString("base64");
const WEAK_WORDS = ["Winter", "Summer", "Spring", "Autumn"];
export const lowEntropyPassword: Recipe = (r) => `${r.pick(WEAK_WORDS)}${String(2020 + r.int(7))}!`;

/* ── Hard-negative recipes ── */

export const placeholderVar = (): string => joinParts("$", "{DB_PASSWORD}");
export const placeholderMustache = (): string => "{{ api_token }}";
export const placeholderText = (): string => "YOUR_API_KEY";
export const changeMe = (): string => "changeme";
export const sha256Hex: Recipe = (r) => r.str(ALPHA_HEX, 64);
export const gitSha: Recipe = (r) => r.str(ALPHA_HEX, 40);
export const uuid: Recipe = (r) => [8, 4, 4, 4, 12].map((n) => r.str(ALPHA_HEX, n)).join("-");
export const testCard = (): string => ["4111", "1111", "1111", "1111"].join(" ");

/* ── Domain recipes (hosts come from CORPUS_DOMAINS or reserved examples) ── */

const SUBS = ["svc", "api", "gw", "portal", "wiki", "build", "vault"];
const sub = (r: Rng): string => r.pick(SUBS);
export const domainUrl: Recipe = (r) =>
  `https://${sub(r)}.${DOMAIN_A}/api/v${String(1 + r.int(3))}`;
export const domainHostPort: Recipe = (r) => `${sub(r)}.${DOMAIN_B}:${String(5000 + r.int(4000))}`;
export const domainDeep: Recipe = (r) => `${sub(r)}.${sub(r)}.${DOMAIN_A}`;
export const domainEmail: Recipe = (r) =>
  `${r.pick(["ops", "svc", "admin"])}${r.str(ALPHA_DIGITS, 3)}@${DOMAIN_B}`;
export const domainUpper: Recipe = (r) =>
  `HTTPS://${sub(r).toUpperCase()}.${DOMAIN_A.toUpperCase()}/HOME`;
export const domainTest: Recipe = (r) => `${sub(r)}.${DOMAIN_C}:${String(8000 + r.int(1000))}`;
export const domainTestUrl: Recipe = (r) => `http://${sub(r)}.${DOMAIN_C}/health`;
export const domainBoundary: Recipe = (r) => `${r.pick(["not", "my", "x"])}${DOMAIN_A}`;
export const domainPublic: Recipe = (r) =>
  r.pick(["https://www.example.com/docs", "https://docs.example.org/guide"]);

/* ── Personal and corporate recipes ── */

export const phone: Recipe = (r) => `+7 (000) 555-01-${r.str(ALPHA_DIGITS, 2)}`;
export const personalEmail: Recipe = (r) =>
  `user${r.str(ALPHA_DIGITS, 5)}@${r.pick(["mail.test", "post.invalid", "inbox.example"])}`;
export const passport: Recipe = (r) => `00 00 ${r.str(ALPHA_DIGITS, 6)}`;
export const snils: Recipe = (r) => {
  const d = wrongDigits(r, 11, snilsValid);
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 9)} ${d.slice(9)}`;
};
export const inn: Recipe = (r) => wrongDigits(r, 12, innValid);
const STREETS = ["Тестовая", "Образцовая", "Примерная"];
export const address: Recipe = (r) =>
  `г. Вымышленск, ул. ${r.pick(STREETS)}, д. ${String(1 + r.int(80))}, кв. ${String(1 + r.int(200))}`;
export const birthDate: Recipe = (r) =>
  `${String(1 + r.int(28)).padStart(2, "0")}.${String(1 + r.int(12)).padStart(2, "0")}.${String(1960 + r.int(40))}`;

const COMPANIES = [
  "Initech Holdings",
  "Globex Systems",
  "Umbrella Logistics",
  "Hooli Partners",
  "Stark Components",
  "Wayne Materials",
];
const CODENAMES = ["Northstar", "Bluebird", "Redwood", "Tidewater"];
const quarter = (r: Rng): string => `Q${String(1 + r.int(4))} 2027`;
export const csForecast: Recipe = (r) =>
  `Internal revenue forecast for ${quarter(r)}: ${String(10 + r.int(80))}.${String(r.int(10))}M with ${String(5 + r.int(20))}% margin`;
export const csAcquisition: Recipe = (r) =>
  `The board approved the acquisition of ${r.pick(COMPANIES)} in ${quarter(r)}, announcement after closing`;
export const csSupplier: Recipe = (r) =>
  `Supplier ${r.pick(COMPANIES)} granted a ${String(5 + r.int(20))}% volume discount on the 2027 contract`;
export const csRestructuring: Recipe = (r) =>
  `Draft restructuring plan: reduce the ${r.pick(["support", "sales", "ops"])} team by ${String(5 + r.int(40))} positions by ${quarter(r)}`;
export const csRoadmap: Recipe = (r) =>
  `Unreleased product ${r.pick(CODENAMES)} ships in ${quarter(r)}, pricing is not announced`;
export const csPricing: Recipe = (r) =>
  `Enterprise discount matrix for ${quarter(r)}: tier A ${String(10 + r.int(10))}%, tier B ${String(20 + r.int(10))}%`;
