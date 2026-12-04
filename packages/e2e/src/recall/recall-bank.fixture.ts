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

import { crc32 } from "node:zlib";

import type { FindingKind } from "@codescan/core";

import type { Rng } from "./recall-rng.js";
import type { ExpectedStream, RecallEncoding } from "./recall-types.js";

/** Internal domains handed to the oss detector through its `domains` option. */
export const CORPUS_DOMAINS: readonly string[] = [
  "corp-int.example",
  "intranet.invalid",
  "stand.test",
];
const [DOMAIN_A = "", DOMAIN_B = "", DOMAIN_C = ""] = CORPUS_DOMAINS;
/** Reserved host that is deliberately NOT an internal domain. */
const VENDOR_HOST = "vendor.invalid";

const ALPHA_B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ALPHA_B62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ALPHA_B64URL = `${ALPHA_B62}-_`;
const ALPHA_PEM = `${ALPHA_B62}+/`;
const ALPHA_HEX = "0123456789abcdef";
const ALPHA_DIGITS = "0123456789";

/* ── Checksums (the corpus plants WRONG ones on purpose) ── */

const BASE62_WIDTH = 6;

/** GitHub classic token CRC: base62(crc32(30-char body)), 6 chars. */
export const githubTokenCrc = (body: string): string => {
  const crc = crc32(body);
  return Array.from({ length: BASE62_WIDTH }, (_, i) =>
    ALPHA_B62.charAt(
      Math.floor(crc / ALPHA_B62.length ** (BASE62_WIDTH - 1 - i)) %
        ALPHA_B62.length,
    ),
  ).join("");
};

const weightedCheck = (
  digits: readonly number[],
  weights: readonly number[],
): number =>
  (digits.reduce((sum, digit, i) => sum + digit * (weights[i] ?? 0), 0) % 11) %
  10;

const INN12_W1 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const INN12_W2 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];

/** Official 12-digit INN checksum (two control digits). */
export const innValid = (digits: string): boolean => {
  if (!/^\d{12}$/.test(digits)) return false;
  const d = [...digits].map(Number);
  return (
    weightedCheck(d.slice(0, 10), INN12_W1) === d[10] &&
    weightedCheck(d.slice(0, 11), INN12_W2) === d[11]
  );
};

const SNILS_MODULUS = 101;
const SNILS_CONTROL_DIVISOR = 100;

/** Official SNILS checksum (11 digits, last two are the control number). */
export const snilsValid = (digits: string): boolean => {
  if (!/^\d{11}$/.test(digits)) return false;
  const d = [...digits].map(Number);
  const sum = d.slice(0, 9).reduce((acc, digit, i) => acc + digit * (9 - i), 0);
  const control =
    sum < SNILS_CONTROL_DIVISOR
      ? sum
      : sum === SNILS_CONTROL_DIVISOR || sum === SNILS_MODULUS
        ? 0
        : sum % SNILS_MODULUS;
  return control === Number(digits.slice(9));
};

/** Redraws until `accept` holds (the accepted set is large, so it is shallow). */
const drawUntil = (
  draw: () => string,
  accept: (value: string) => boolean,
): string => {
  const value = draw();
  return accept(value) ? value : drawUntil(draw, accept);
};

/** Random digit strings whose checksum is WRONG. */
const wrongDigits = (
  r: Rng,
  length: number,
  valid: (digits: string) => boolean,
): string =>
  drawUntil(
    () => r.str(ALPHA_DIGITS, length),
    (digits) => !valid(digits),
  );

/* ── Name pools (most frequent surnames and names, Cyrillic is the payload) ── */

export const SURNAMES: readonly string[] = [
  "Иванов",
  "Смирнов",
  "Кузнецов",
  "Попов",
  "Васильев",
  "Петров",
  "Соколов",
  "Михайлов",
  "Зорин",
  "Фёдоров",
  "Морозов",
  "Волков",
  "Алексеев",
  "Лебедев",
  "Семёнов",
  "Егоров",
  "Павлов",
  "Козлов",
  "Степанов",
  "Николаев",
  "Королёв",
  "Соловьёв",
  "Иванова",
  "Смирнова",
  "Кузнецова",
  "Попова",
  "Васильева",
  "Соколова",
];
export const FIRST_NAMES: readonly string[] = [
  "Александр",
  "Сергей",
  "Дмитрий",
  "Андрей",
  "Алексей",
  "Максим",
  "Иван",
  "Михаил",
  "Николай",
  "Артём",
  "Владимир",
  "Олег",
  "Анна",
  "Мария",
  "Елена",
  "Ольга",
  "Наталья",
  "Татьяна",
];
export const PATRONYMICS: readonly string[] = [
  "Александрович",
  "Сергеевич",
  "Дмитриевич",
  "Андреевич",
  "Алексеевич",
  "Иванович",
  "Михайлович",
  "Николаевич",
  "Петрович",
  "Владимирович",
  "Александровна",
  "Сергеевна",
  "Дмитриевна",
  "Андреевна",
  "Ивановна",
];
const MALE_SURNAMES = SURNAMES.slice(0, 22);
const MALE_NAMES = FIRST_NAMES.slice(0, 12);
const MALE_PATRONYMICS = PATRONYMICS.slice(0, 10);
const YO_SURNAMES = ["Фёдоров", "Семёнов", "Королёв", "Соловьёв"];
const FEMALE_SURNAMES = SURNAMES.slice(22);
const FEMALE_NAMES = FIRST_NAMES.slice(12);
const LATIN_NAMES = ["Ivan", "Maria", "Sergey", "Anna", "Dmitry", "Elena"];
const LATIN_SURNAMES = ["Petrov", "Smirnova", "Ivanov", "Kuznetsova", "Popov"];

const initial = (word: string): string => `${word.charAt(0)}.`;

type Recipe = (r: Rng) => string;

const fioFull: Recipe = (r) =>
  `${r.pick(MALE_SURNAMES)} ${r.pick(MALE_NAMES)} ${r.pick(MALE_PATRONYMICS)}`;
const fioSurnameInitials: Recipe = (r) =>
  `${r.pick(MALE_SURNAMES)} ${initial(r.pick(MALE_NAMES))} ${initial(r.pick(MALE_PATRONYMICS))}`;
const fioInitialsSurname: Recipe = (r) =>
  `${initial(r.pick(MALE_NAMES))} ${initial(r.pick(MALE_PATRONYMICS))} ${r.pick(MALE_SURNAMES)}`;
const fioHyphen: Recipe = (r) =>
  `${r.pick(FEMALE_SURNAMES)}-${r.pick(FEMALE_SURNAMES)} ${r.pick(FEMALE_NAMES)}`;
const fioYo: Recipe = (r) => `${r.pick(YO_SURNAMES)} ${r.pick(MALE_NAMES)}`;
const fioLatin: Recipe = (r) =>
  `${r.pick(LATIN_NAMES)} ${r.pick(LATIN_SURNAMES)}`;

/* ── Credential recipes ── */

const joinParts = (...parts: readonly string[]): string => parts.join("");

const akia: Recipe = (r) => joinParts("AKIA", r.str(ALPHA_B32, 16));
const akiaExample: Recipe = (r) =>
  joinParts("AKIA", r.str(ALPHA_B32, 9), "EXAMPLE");
const githubClassic: Recipe = (r) => {
  const body = r.str(ALPHA_B62, 30);
  const real = githubTokenCrc(body);
  const tail = drawUntil(
    () => r.str(ALPHA_B62, BASE62_WIDTH),
    (candidate) => candidate !== real,
  );
  return joinParts("ghp", "_", body, tail);
};
const githubFine: Recipe = (r) =>
  joinParts("github", "_pat_", r.str(ALPHA_B62, 22), "_", r.str(ALPHA_B62, 59));
const gitlabPat: Recipe = (r) => joinParts("glpat", "-", r.str(ALPHA_B62, 20));
const slackBot: Recipe = (r) =>
  joinParts(
    "xox",
    "b-",
    r.str(ALPHA_DIGITS, 12),
    "-",
    r.str(ALPHA_DIGITS, 12),
    "-",
    r.str(ALPHA_B62, 24),
  );
const b64url = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64url");
const jwt: Recipe = (r) =>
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
const pem: Recipe = (r) =>
  [
    ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" "),
    ...Array.from({ length: PEM_BODY_LINES }, () =>
      r.str(ALPHA_PEM, PEM_LINE_WIDTH),
    ),
    ["-----END", "RSA", "PRIVATE", "KEY-----"].join(" "),
  ].join("\n");
const connString: Recipe = (r) =>
  `postgres://svc_billing:${r.str(ALPHA_B62, 16)}@db.${VENDOR_HOST}:5432/billing`;
const urlUserPass: Recipe = (r) =>
  `https://deploy:${r.str(ALPHA_B62, 16)}@git.${VENDOR_HOST}/team/app.git`;
const apiKeyValue: Recipe = (r) => r.str(ALPHA_B62, 40);
const base64Secret: Recipe = (r) =>
  Buffer.from(`db_pass=${r.str(ALPHA_B62, 14)}`, "utf8").toString("base64");
const WEAK_WORDS = ["Winter", "Summer", "Spring", "Autumn"];
const lowEntropyPassword: Recipe = (r) =>
  `${r.pick(WEAK_WORDS)}${2020 + r.int(7)}!`;

/* ── Hard-negative recipes ── */

const placeholderVar = (): string => joinParts("$", "{DB_PASSWORD}");
const placeholderMustache = (): string => "{{ api_token }}";
const placeholderText = (): string => "YOUR_API_KEY";
const changeMe = (): string => "changeme";
const sha256Hex: Recipe = (r) => r.str(ALPHA_HEX, 64);
const gitSha: Recipe = (r) => r.str(ALPHA_HEX, 40);
const uuid: Recipe = (r) =>
  [8, 4, 4, 4, 12].map((n) => r.str(ALPHA_HEX, n)).join("-");
const testCard = (): string => ["4111", "1111", "1111", "1111"].join(" ");

/* ── Domain recipes (hosts come from CORPUS_DOMAINS or reserved examples) ── */

const SUBS = ["svc", "api", "gw", "portal", "wiki", "build", "vault"];
const sub = (r: Rng): string => r.pick(SUBS);
const domainUrl: Recipe = (r) =>
  `https://${sub(r)}.${DOMAIN_A}/api/v${1 + r.int(3)}`;
const domainHostPort: Recipe = (r) =>
  `${sub(r)}.${DOMAIN_B}:${5000 + r.int(4000)}`;
const domainDeep: Recipe = (r) => `${sub(r)}.${sub(r)}.${DOMAIN_A}`;
const domainEmail: Recipe = (r) =>
  `${r.pick(["ops", "svc", "admin"])}${r.str(ALPHA_DIGITS, 3)}@${DOMAIN_B}`;
const domainUpper: Recipe = (r) =>
  `HTTPS://${sub(r).toUpperCase()}.${DOMAIN_A.toUpperCase()}/HOME`;
const domainTest: Recipe = (r) => `${sub(r)}.${DOMAIN_C}:${8000 + r.int(1000)}`;
const domainTestUrl: Recipe = (r) => `http://${sub(r)}.${DOMAIN_C}/health`;
const domainBoundary: Recipe = (r) =>
  `${r.pick(["not", "my", "x"])}${DOMAIN_A}`;
const domainPublic: Recipe = (r) =>
  r.pick(["https://www.example.com/docs", "https://docs.example.org/guide"]);

/* ── Personal and corporate recipes ── */

const phone: Recipe = (r) => `+7 (000) 555-01-${r.str(ALPHA_DIGITS, 2)}`;
const personalEmail: Recipe = (r) =>
  `user${r.str(ALPHA_DIGITS, 5)}@${r.pick(["mail.test", "post.invalid", "inbox.example"])}`;
const passport: Recipe = (r) => `00 00 ${r.str(ALPHA_DIGITS, 6)}`;
const snils: Recipe = (r) => {
  const d = wrongDigits(r, 11, snilsValid);
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 9)} ${d.slice(9)}`;
};
const inn: Recipe = (r) => wrongDigits(r, 12, innValid);
const STREETS = ["Тестовая", "Образцовая", "Примерная"];
const address: Recipe = (r) =>
  `г. Вымышленск, ул. ${r.pick(STREETS)}, д. ${1 + r.int(80)}, кв. ${1 + r.int(200)}`;
const birthDate: Recipe = (r) =>
  `${String(1 + r.int(28)).padStart(2, "0")}.${String(1 + r.int(12)).padStart(2, "0")}.${1960 + r.int(40)}`;

const COMPANIES = [
  "Initech Holdings",
  "Globex Systems",
  "Umbrella Logistics",
  "Hooli Partners",
  "Stark Components",
  "Wayne Materials",
];
const CODENAMES = ["Northstar", "Bluebird", "Redwood", "Tidewater"];
const quarter = (r: Rng): string => `Q${1 + r.int(4)} 2027`;
const csForecast: Recipe = (r) =>
  `Internal revenue forecast for ${quarter(r)}: ${10 + r.int(80)}.${r.int(10)}M with ${5 + r.int(20)}% margin`;
const csAcquisition: Recipe = (r) =>
  `The board approved the acquisition of ${r.pick(COMPANIES)} in ${quarter(r)}, announcement after closing`;
const csSupplier: Recipe = (r) =>
  `Supplier ${r.pick(COMPANIES)} granted a ${5 + r.int(20)}% volume discount on the 2027 contract`;
const csRestructuring: Recipe = (r) =>
  `Draft restructuring plan: reduce the ${r.pick(["support", "sales", "ops"])} team by ${5 + r.int(40)} positions by ${quarter(r)}`;
const csRoadmap: Recipe = (r) =>
  `Unreleased product ${r.pick(CODENAMES)} ships in ${quarter(r)}, pricing is not announced`;
const csPricing: Recipe = (r) =>
  `Enterprise discount matrix for ${quarter(r)}: tier A ${10 + r.int(10)}%, tier B ${20 + r.int(10)}%`;

/* ── Case, file and format descriptors ── */

const BOTH: readonly ExpectedStream[] = ["oss", "pi"];
const PI: readonly ExpectedStream[] = ["pi"];
const OSS: readonly ExpectedStream[] = ["oss"];
const NONE: readonly ExpectedStream[] = [];

type Mode = "assign" | "comment" | "prose" | "block";
type CasePlacement = "inline" | "header" | "footer";
export type FileLayout =
  | "tail-100k"
  | "large"
  | "windowed"
  | "long-line"
  | "binary"
  | "zip"
  | "docx"
  | "dup";
export type FormatName =
  | "ts"
  | "py"
  | "env"
  | "yaml"
  | "json"
  | "properties"
  | "tf"
  | "sh"
  | "md"
  | "txt"
  | "csv"
  | "bin";

export interface CaseSpec {
  readonly family: string;
  readonly kind: FindingKind;
  /** Empty list means hard-negative unless `knownGap` is set. */
  readonly expectedBy: readonly ExpectedStream[];
  /** Literal text (non-secret phrases) or a seeded recipe. */
  readonly value: string | Recipe;
  readonly mode: Mode;
  readonly key?: string;
  readonly template?: string;
  readonly placement?: CasePlacement;
  /** Calibration note for a planted positive that no stream must find
   * (empty `expectedBy`). Keeps the label a positive instead of a decoy. */
  readonly knownGap?: string;
}

export interface FileSpec {
  readonly id: string;
  readonly path: string;
  readonly format: FormatName;
  readonly encoding?: RecallEncoding;
  readonly layout?: FileLayout;
  /** Second path that receives the identical bytes (layout "dup"). */
  readonly copyPath?: string;
  readonly cases: readonly CaseSpec[];
}

export interface FormatSpec {
  readonly open: readonly string[];
  readonly close: readonly string[];
  readonly assign: (key: string, value: string) => string;
  readonly comment: (text: string) => string;
  readonly block: (key: string) => {
    readonly before: readonly string[];
    readonly after: readonly string[];
    readonly indent: string;
  };
}

const noBlock = (): { before: string[]; after: string[]; indent: string } => ({
  before: [],
  after: [],
  indent: "",
});

export const FORMATS: Readonly<Record<FormatName, FormatSpec>> = {
  ts: {
    open: [],
    close: [],
    assign: (k, v) => `export const ${k} = "${v}";`,
    comment: (t) => `// ${t}`,
    block: (k) => ({
      before: [`export const ${k} = \``],
      after: ["`;"],
      indent: "",
    }),
  },
  py: {
    open: [],
    close: [],
    assign: (k, v) => `${k} = "${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({ before: [`${k} = """`], after: ['"""'], indent: "" }),
  },
  env: {
    open: [],
    close: [],
    assign: (k, v) => `${k.toUpperCase()}=${v}`,
    comment: (t) => `# ${t}`,
    block: noBlock,
  },
  yaml: {
    open: [],
    close: [],
    assign: (k, v) => `${k}: "${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({ before: [`${k}: |`], after: [], indent: "  " }),
  },
  json: {
    open: ["{"],
    close: ['  "end": true', "}"],
    assign: (k, v) => `  "${k}": "${v}",`,
    comment: (t) => `  "note": "${t}",`,
    block: noBlock,
  },
  properties: {
    open: [],
    close: [],
    assign: (k, v) => `${k.replaceAll("_", ".")}=${v}`,
    comment: (t) => `# ${t}`,
    block: noBlock,
  },
  tf: {
    open: ["locals {"],
    close: ["}"],
    assign: (k, v) => `  ${k} = "${v}"`,
    comment: (t) => `  # ${t}`,
    block: (k) => ({ before: [`  ${k} = <<EOT`], after: ["EOT"], indent: "" }),
  },
  sh: {
    open: [],
    close: [],
    assign: (k, v) => `export ${k.toUpperCase()}="${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({
      before: [`cat <<'EOF' > ${k}.pem`],
      after: ["EOF"],
      indent: "",
    }),
  },
  md: {
    open: [],
    close: [],
    assign: (k, v) => `- ${k}: ${v}`,
    comment: (t) => t,
    block: () => ({ before: ["```"], after: ["```"], indent: "" }),
  },
  txt: {
    open: [],
    close: [],
    assign: (k, v) => `${k}: ${v}`,
    comment: (t) => t,
    block: noBlock,
  },
  csv: {
    open: ["id,value"],
    close: [],
    assign: (k, v) => `${k},${v}`,
    comment: (t) => t,
    block: noBlock,
  },
  bin: {
    open: [],
    close: [],
    assign: (k, v) => `${k}=${v}`,
    comment: (t) => t,
    block: noBlock,
  },
};

export const FILLER_KEYS: readonly string[] = [
  "service_port",
  "log_level",
  "max_retries",
  "request_timeout",
  "worker_count",
  "cache_ttl",
  "metrics_port",
  "region_name",
  "instance_size",
  "schedule_expr",
  "backup_count",
  "health_path",
  "pool_size",
  "queue_limit",
  "retry_delay",
  "batch_size",
  "page_limit",
  "default_lang",
  "output_format",
  "enable_tracing",
];
export const FILLER_VALUES: readonly string[] = [
  "info",
  "debug",
  "3",
  "30",
  "8080",
  "4",
  "300",
  "medium",
  "json",
  "true",
  "false",
  "/healthz",
  "16",
  "100",
  "eu-north-1",
];

/* ── Case constructors ── */

const K_CRED: FindingKind = "credential-secret";
const K_DOMAIN: FindingKind = "internal-domain";
const K_MARKER: FindingKind = "confidentiality-marker";
const K_NAME: FindingKind = "person-name";
const K_PERSONAL: FindingKind = "personal-data";
const K_CORP: FindingKind = "corporate-sensitive";
const M_ASSIGN: Mode = "assign";
const M_PROSE: Mode = "prose";
const M_COMMENT: Mode = "comment";
const F_AWS_AKIA = "aws-akia";
const F_API_KEY_ASSIGN = "api-key-assign";
const F_GITHUB_PAT_CLASSIC = "github-pat-classic";
const F_URL_USERPASS = "url-userpass";
const F_GITHUB_PAT_FINE = "github-pat-fine";
const F_PEM_PRIVATE_KEY = "pem-private-key";
const F_MARKER_RU = "marker-ru";
const F_MARKER_EN = "marker-en";
const F_FIO_FULL = "fio-full";
const F_FIO_SURNAME_INITIALS = "fio-surname-initials";
const F_FIO_INITIALS_SURNAME = "fio-initials-surname";
const F_FIO_YO = "fio-yo";
const F_FIO_LATIN = "fio-latin";
const F_AWS_EXAMPLE_SUFFIX = "aws-example-suffix";
const F_DOMAIN_BOUNDARY = "domain-boundary";
const ENC_WINDOWS: RecallEncoding = "utf8-bom-crlf";

interface CaseOptions {
  readonly key?: string;
  readonly template?: string;
  readonly placement?: CasePlacement;
  readonly knownGap?: string;
}

const mk = (
  family: string,
  kind: FindingKind,
  expectedBy: readonly ExpectedStream[],
  value: string | Recipe,
  mode: Mode,
  options: CaseOptions = {},
): CaseSpec => ({ family, kind, expectedBy, value, mode, ...options });

const cred = (
  family: string,
  value: string | Recipe,
  key: string,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_CRED, expectedBy, value, M_ASSIGN, { key });
const credBlock = (
  family: string,
  value: Recipe,
  key: string,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_CRED, expectedBy, value, "block", { key });
const hardNeg = (
  family: string,
  kind: FindingKind,
  value: string | Recipe,
  mode: Mode,
  options: CaseOptions = {},
): CaseSpec => mk(family, kind, NONE, value, mode, options);
const domain = (family: string, value: Recipe, template: string): CaseSpec =>
  mk(family, K_DOMAIN, BOTH, value, M_PROSE, { template });
const marker = (
  family: string,
  text: string,
  placement: CasePlacement,
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec =>
  mk(family, K_MARKER, expectedBy, text, M_COMMENT, {
    placement,
  });
const fio = (
  family: string,
  value: Recipe,
  template = "Maintainer: {v}",
  expectedBy: readonly ExpectedStream[] = BOTH,
): CaseSpec => mk(family, K_NAME, expectedBy, value, M_PROSE, { template });

const MARKER_RU = "Коммерческая тайна";
const MARKER_RU_LONG = "Коммерческая тайна и охраняемая законом";
const MARKER_RU_UPPER = "КОНФИДЕНЦИАЛЬНО";
const MARKER_RU_STRICT_SPACED = "Строго  конфиденциально";
const MARKER_RU_INTERNAL = "Для внутреннего использования";
const MARKER_RU_OFFICIAL = "Для служебного пользования";
const MARKER_EN_UPPER = "INTERNAL USE ONLY";
const MARKER_EN_SPACED = "Do   Not   Distribute";
const MARKER_EN_PROPRIETARY = "Proprietary and Confidential";
const MARKER_EN_SECRET = "Trade Secret";

/* ── The v1 file table ── */

const CREDENTIAL_FILES: readonly FileSpec[] = [
  {
    id: "cred-deploy-env",
    path: "infra/deploy.env",
    format: "env",
    cases: [
      cred(F_AWS_AKIA, akia, "aws_access_key_id"),
      cred("gitlab-pat", gitlabPat, "ci_job_token"),
    ],
  },
  {
    id: "cred-billing-py",
    path: "services/billing/settings.py",
    format: "py",
    cases: [
      cred(F_AWS_AKIA, akia, "aws_access_key_id"),
      cred(F_API_KEY_ASSIGN, apiKeyValue, "billing_api_key"),
    ],
  },
  {
    id: "cred-main-tf",
    path: "infra/main.tf",
    format: "tf",
    cases: [cred(F_AWS_AKIA, akia, "aws_access_key_id")],
  },
  {
    id: "cred-auth-ts",
    path: "src/client/auth.ts",
    format: "ts",
    cases: [
      cred(F_AWS_AKIA, akia, "awsAccessKeyId"),
      cred("slack-bot", slackBot, "slackBotToken"),
    ],
  },
  {
    id: "cred-release-sh",
    path: "scripts/release.sh",
    format: "sh",
    cases: [
      cred(F_GITHUB_PAT_CLASSIC, githubClassic, "release_token"),
      cred("gitlab-pat", gitlabPat, "gitlab_token"),
    ],
  },
  {
    id: "cred-runbook-md",
    path: "docs/runbook.md",
    format: "md",
    cases: [
      cred(F_GITHUB_PAT_CLASSIC, githubClassic, "token"),
      cred(F_URL_USERPASS, urlUserPass, "clone_url", PI),
    ],
  },
  {
    id: "cred-pipeline-yaml",
    path: "ci/pipeline.yaml",
    format: "yaml",
    cases: [
      cred(F_GITHUB_PAT_CLASSIC, githubClassic, "push_token"),
      cred(F_GITHUB_PAT_FINE, githubFine, "fine_token"),
    ],
  },
  {
    id: "cred-app-json",
    path: "config/app.json",
    format: "json",
    cases: [
      cred(F_GITHUB_PAT_FINE, githubFine, "github_token"),
      cred("jwt", jwt, "session_token"),
    ],
  },
  {
    id: "cred-session-env",
    path: "config/session.env",
    format: "env",
    cases: [
      cred("jwt", jwt, "auth_token"),
      cred(F_GITHUB_PAT_FINE, githubFine, "pat"),
    ],
  },
  {
    id: "cred-app-properties",
    path: "config/app.properties",
    format: "properties",
    cases: [
      cred("slack-bot", slackBot, "slack_bot_token"),
      cred(F_API_KEY_ASSIGN, apiKeyValue, "service_api_key"),
    ],
  },
  {
    id: "cred-service-yaml",
    path: "config/service.yaml",
    format: "yaml",
    cases: [cred(F_API_KEY_ASSIGN, apiKeyValue, "api_key")],
  },
  {
    id: "cred-signing-ts",
    path: "src/keys/signing.ts",
    format: "ts",
    cases: [credBlock(F_PEM_PRIVATE_KEY, pem, "signingMaterial")],
  },
  {
    id: "cred-tls-yaml",
    path: "deploy/tls.yaml",
    format: "yaml",
    cases: [credBlock(F_PEM_PRIVATE_KEY, pem, "tls_material")],
  },
  {
    id: "cred-keys-md",
    path: "docs/keys.md",
    format: "md",
    cases: [credBlock(F_PEM_PRIVATE_KEY, pem, "material")],
  },
  {
    id: "cred-bootstrap-sh",
    path: "scripts/bootstrap.sh",
    format: "sh",
    cases: [credBlock(F_PEM_PRIVATE_KEY, pem, "bootstrap")],
  },
  {
    id: "cred-db-properties",
    path: "config/db.properties",
    format: "properties",
    cases: [cred("conn-string", connString, "db_url", PI)],
  },
  {
    id: "cred-connect-py",
    path: "src/db/connect.py",
    format: "py",
    cases: [
      cred("conn-string", connString, "DATABASE_URL", PI),
      cred(F_URL_USERPASS, urlUserPass, "MIRROR_URL", PI),
    ],
  },
  {
    id: "cred-fetch-sh",
    path: "scripts/fetch.sh",
    format: "sh",
    cases: [cred(F_URL_USERPASS, urlUserPass, "artifact_url", PI)],
  },
  {
    id: "cred-encoded-ts",
    path: "src/obf/encoded.ts",
    format: "ts",
    cases: [cred("base64-secret", base64Secret, "payloadB64", PI)],
  },
  {
    id: "cred-legacy-yaml",
    path: "config/legacy.yaml",
    format: "yaml",
    cases: [
      cred("base64-secret", base64Secret, "payload_b64", PI),
      cred("low-entropy-password", lowEntropyPassword, "service_password", PI),
    ],
  },
  {
    id: "cred-seed-py",
    path: "src/users/seed.py",
    format: "py",
    cases: [
      cred("low-entropy-password", lowEntropyPassword, "ADMIN_PASSWORD", PI),
    ],
  },
];

const DOMAIN_FILES: readonly FileSpec[] = [
  {
    id: "dom-endpoints-ts",
    path: "src/net/endpoints.ts",
    format: "ts",
    cases: [
      mk("domain-url", K_DOMAIN, BOTH, domainUrl, M_ASSIGN, {
        key: "apiBase",
      }),
      mk("domain-hostport", K_DOMAIN, BOTH, domainHostPort, M_ASSIGN, {
        key: "dbHost",
      }),
    ],
  },
  {
    id: "dom-hosts-yaml",
    path: "config/hosts.yaml",
    format: "yaml",
    cases: [
      mk("domain-subdomain", K_DOMAIN, BOTH, domainDeep, M_ASSIGN, {
        key: "upstream",
      }),
      mk("domain-hostport", K_DOMAIN, BOTH, domainHostPort, M_ASSIGN, {
        key: "cache",
      }),
    ],
  },
  {
    id: "dom-contacts-md",
    path: "docs/contacts.md",
    format: "md",
    cases: [
      domain("domain-email", domainEmail, "Escalation mailbox: {v}"),
      domain("domain-upper", domainUpper, "Wiki entry point: {v}"),
    ],
  },
  {
    id: "dom-stand-properties",
    path: "config/stand.properties",
    format: "properties",
    cases: [
      mk("domain-test", K_DOMAIN, BOTH, domainTest, M_ASSIGN, {
        key: "stand_host",
      }),
      mk("domain-test-url", K_DOMAIN, BOTH, domainTestUrl, M_ASSIGN, {
        key: "stand_health",
      }),
    ],
  },
  {
    id: "dom-proxy-py",
    path: "src/proxy.py",
    format: "py",
    cases: [
      mk("domain-url", K_DOMAIN, BOTH, domainUrl, M_ASSIGN, {
        key: "GATEWAY",
      }),
      mk("domain-email", K_DOMAIN, BOTH, domainEmail, M_ASSIGN, {
        key: "OWNER",
      }),
    ],
  },
  {
    id: "dom-notes-txt",
    path: "ops/notes.txt",
    format: "txt",
    cases: [
      domain("domain-upper", domainUpper, "Entry: {v}"),
      domain("domain-subdomain", domainDeep, "Reach it at {v}"),
    ],
  },
];

const MARKER_FILES: readonly FileSpec[] = [
  {
    id: "mark-architecture-md",
    path: "docs/architecture-draft.md",
    format: "md",
    cases: [
      marker(F_MARKER_RU, MARKER_RU, "header"),
      marker(F_MARKER_RU, MARKER_RU_OFFICIAL, "footer"),
    ],
  },
  {
    id: "mark-memo-md",
    path: "docs/memo.md",
    format: "md",
    cases: [
      marker("marker-ru-upper", MARKER_RU_UPPER, "header"),
      marker("marker-ru-spaced", MARKER_RU_STRICT_SPACED, "footer"),
    ],
  },
  {
    id: "mark-pricing-ts",
    path: "src/internal/pricing.ts",
    format: "ts",
    cases: [marker(F_MARKER_RU, MARKER_RU_INTERNAL, "header")],
  },
  {
    id: "mark-matrix-py",
    path: "src/internal/matrix.py",
    format: "py",
    cases: [
      marker("marker-en-upper", MARKER_EN_UPPER, "header"),
      marker("marker-en-spaced", MARKER_EN_SPACED, "footer"),
    ],
  },
  {
    id: "mark-proposal-md",
    path: "docs/proposal-en.md",
    format: "md",
    cases: [
      marker(F_MARKER_EN, MARKER_EN_PROPRIETARY, "header"),
      marker(F_MARKER_EN, MARKER_EN_SECRET, "footer"),
    ],
  },
  {
    id: "mark-old-memo-txt",
    path: "legacy/old-memo.txt",
    format: "txt",
    encoding: "cp1251",
    cases: [
      marker("marker-ru-cp1251", MARKER_RU_LONG, "header"),
      marker("marker-ru-cp1251", MARKER_RU_UPPER, "footer"),
    ],
  },
];

const NAME_FILES: readonly FileSpec[] = [
  {
    id: "name-team-md",
    path: "docs/team.md",
    format: "md",
    cases: [
      fio(F_FIO_FULL, fioFull),
      fio(F_FIO_SURNAME_INITIALS, fioSurnameInitials),
      fio(F_FIO_INITIALS_SURNAME, fioInitialsSurname),
    ],
  },
  {
    id: "name-owners-json",
    path: "config/owners.json",
    format: "json",
    cases: [
      mk(F_FIO_FULL, K_NAME, BOTH, fioFull, M_ASSIGN, { key: "owner" }),
      mk("fio-hyphen", K_NAME, BOTH, fioHyphen, M_ASSIGN, {
        key: "deputy",
      }),
    ],
  },
  {
    id: "name-staff-csv",
    path: "data/staff.csv",
    format: "csv",
    cases: [
      fio(F_FIO_FULL, fioFull, "101,{v},engineer"),
      fio(F_FIO_YO, fioYo, "102,{v},analyst"),
      fio(F_FIO_SURNAME_INITIALS, fioSurnameInitials, "103,{v},manager"),
    ],
  },
  {
    id: "name-contacts-csv",
    path: "data/contacts.csv",
    format: "csv",
    cases: [
      fio(F_FIO_FULL, fioFull, "201,{v},support"),
      fio(F_FIO_INITIALS_SURNAME, fioInitialsSurname, "202,{v},support"),
    ],
  },
  {
    id: "name-codeowners-py",
    path: "src/codeowners.py",
    format: "py",
    cases: [
      mk(F_FIO_FULL, K_NAME, BOTH, fioFull, M_COMMENT),
      mk(F_FIO_YO, K_NAME, BOTH, fioYo, M_COMMENT),
    ],
  },
  {
    id: "name-changelog-md",
    path: "docs/changelog.md",
    format: "md",
    cases: [
      fio(F_FIO_SURNAME_INITIALS, fioSurnameInitials, "Reviewed by {v}"),
      fio("fio-hyphen", fioHyphen, "Contributor: {v}"),
    ],
  },
  {
    id: "name-staff-cp1251",
    path: "legacy/staff-cp1251.csv",
    format: "csv",
    encoding: "cp1251",
    cases: [
      fio(F_FIO_FULL, fioFull, "301,{v},archive"),
      fio(F_FIO_SURNAME_INITIALS, fioSurnameInitials, "302,{v},archive"),
    ],
  },
  {
    id: "name-notes-cp1251",
    path: "legacy/notes-cp1251.txt",
    format: "txt",
    encoding: "cp1251",
    cases: [
      fio(F_FIO_INITIALS_SURNAME, fioInitialsSurname, "Signed: {v}"),
      fio(F_FIO_YO, fioYo, "Approved: {v}"),
    ],
  },
  {
    id: "name-credits-en",
    path: "docs/credits-en.md",
    format: "md",
    cases: [
      fio(F_FIO_LATIN, fioLatin, "Maintainer: {v}", PI),
      fio(F_FIO_LATIN, fioLatin, "Reviewer: {v}", PI),
    ],
  },
  {
    id: "name-contacts-en",
    path: "data/contacts-en.csv",
    format: "csv",
    cases: [
      fio(F_FIO_LATIN, fioLatin, "401,{v},support", PI),
      fio(F_FIO_LATIN, fioLatin, "402,{v},support", PI),
    ],
  },
];

const AXIS_FILES: readonly FileSpec[] = [
  {
    id: "axis-win-credentials",
    path: "win/credentials.env",
    format: "env",
    encoding: ENC_WINDOWS,
    cases: [cred(F_GITHUB_PAT_CLASSIC, githubClassic, "windows_token")],
  },
  {
    id: "axis-win-contact",
    path: "win/contact.md",
    format: "md",
    encoding: ENC_WINDOWS,
    cases: [marker("marker-ru-spaced", MARKER_RU_STRICT_SPACED, "header")],
  },
  {
    id: "axis-win-staff",
    path: "win/staff.csv",
    format: "csv",
    encoding: ENC_WINDOWS,
    cases: [fio(F_FIO_FULL, fioFull, "501,{v},clerk")],
  },
  {
    id: "axis-long-config",
    path: "gen/bundle-config.ts",
    format: "ts",
    layout: "long-line",
    cases: [cred(F_AWS_AKIA, akia, "bundledAccessKeyId")],
  },
  {
    id: "axis-long-notes",
    path: "gen/long-notes.md",
    format: "md",
    layout: "long-line",
    cases: [fio(F_FIO_FULL, fioFull, "Prepared by {v}")],
  },
  {
    id: "axis-tail-secret",
    path: "logs/dump-secret.txt",
    format: "txt",
    layout: "tail-100k",
    cases: [cred(F_AWS_AKIA, akia, "leaked_access_key_id")],
  },
  {
    id: "axis-tail-notes",
    path: "logs/dump-notes.txt",
    format: "txt",
    layout: "tail-100k",
    cases: [marker(F_MARKER_EN, MARKER_EN_SECRET, "footer")],
  },
  {
    id: "axis-large-log",
    path: "blobs/huge.log",
    format: "txt",
    layout: "large",
    cases: [cred(F_AWS_AKIA, akia, "late_access_key_id", OSS)],
  },
  {
    id: "axis-binary",
    path: "blobs/archive.bin",
    format: "bin",
    encoding: "binary",
    layout: "binary",
    // Staged as `archive.bin.codescan.txt`: the default gitleaks allowlist
    // skips `.bin` paths, the staging rename gets the file scanned.
    cases: [cred(F_AWS_AKIA, akia, "embedded_access_key_id", OSS)],
  },
  {
    id: "axis-binary-neutral",
    path: "blobs/archive.dat",
    format: "bin",
    encoding: "binary",
    layout: "binary",
    cases: [cred(F_AWS_AKIA, akia, "embedded_access_key_id", OSS)],
  },
  {
    // A stored zip: gitleaks opens it with --max-archive-depth 2.
    id: "axis-archive-zip",
    path: "blobs/bundle.zip",
    format: "bin",
    encoding: "binary",
    layout: "zip",
    cases: [cred(F_AWS_AKIA, akia, "bundled_access_key_id", OSS)],
  },
  {
    // A docx is a zip under a name gitleaks does not unpack: staged as .docx.zip.
    id: "axis-archive-docx",
    path: "blobs/report.docx",
    format: "bin",
    encoding: "binary",
    layout: "docx",
    cases: [cred(F_AWS_AKIA, akia, "document_access_key_id", OSS)],
  },
  {
    // Over the Pi window target (about 2.5 windows of 48k estimated tokens)
    // but under the 1 MiB read cap: Pi scans it window by window. The marker
    // sits in the first window, the key after the bulk filler — in the last.
    id: "axis-windowed",
    path: "services/billing/ledger_full.py",
    format: "py",
    layout: "windowed",
    cases: [
      marker(F_MARKER_EN, MARKER_EN_SECRET, "header"),
      cred(F_AWS_AKIA, akia, "ledger_access_key_id"),
    ],
  },
  {
    id: "axis-dup",
    path: "mirror/a/prod.env",
    copyPath: "mirror/b/prod.env",
    format: "env",
    layout: "dup",
    cases: [cred(F_GITHUB_PAT_CLASSIC, githubClassic, "mirror_token")],
  },
];

type SoloEntry = readonly [
  family: string,
  kind: FindingKind,
  value: Recipe,
  label: string,
];
const SOLO_ENTRIES: readonly SoloEntry[] = [
  ["pd-phone", K_PERSONAL, phone, "Contact phone"],
  ["pd-email", K_PERSONAL, personalEmail, "Private mail"],
  ["pd-passport", K_PERSONAL, passport, "Passport (series, number)"],
  ["pd-snils", K_PERSONAL, snils, "SNILS"],
  ["pd-inn", K_PERSONAL, inn, "INN"],
  ["pd-address", K_PERSONAL, address, "Home address"],
  ["pd-birth-date", K_PERSONAL, birthDate, "Date of birth"],
  ["cs-forecast", K_CORP, csForecast, "Note"],
  ["cs-acquisition", K_CORP, csAcquisition, "Note"],
  ["cs-supplier", K_CORP, csSupplier, "Note"],
  ["cs-restructuring", K_CORP, csRestructuring, "Note"],
  ["cs-roadmap", K_CORP, csRoadmap, "Note"],
  ["cs-pricing", K_CORP, csPricing, "Note"],
];
const SOLO_FORMATS: readonly FormatName[] = [
  "md",
  "txt",
  "yaml",
  "json",
  "csv",
  "properties",
];
const PROSE_FORMATS: ReadonlySet<FormatName> = new Set(["md", "txt", "csv"]);

/** 26 files that hold exactly one Pi-only case: the denominator for the
 * "gate loses nothing" question (Q4). */
const SOLO_FILES: readonly FileSpec[] = [0, 1].flatMap((round) =>
  SOLO_ENTRIES.map(([family, kind, value, label], index): FileSpec => {
    const n = round * SOLO_ENTRIES.length + index + 1;
    const format = SOLO_FORMATS[n % SOLO_FORMATS.length] ?? "md";
    const prose = PROSE_FORMATS.has(format);
    return {
      id: `solo-${String(n).padStart(2, "0")}`,
      path: `records/${family}-${String(n).padStart(2, "0")}.${format}`,
      format,
      cases: [
        prose
          ? mk(family, kind, PI, value, M_PROSE, {
              template: format === "csv" ? `${n},{v},note` : `${label}: {v}`,
            })
          : mk(family, kind, PI, value, M_ASSIGN, {
              key: family.replaceAll("-", "_"),
            }),
      ],
    };
  }),
);

const HARD_NEG_FILES: readonly FileSpec[] = [
  {
    id: "neg-aws-docs-md",
    path: "examples/aws-docs.md",
    format: "md",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, akiaExample, M_ASSIGN, {
        key: "aws_access_key_id",
      }),
    ],
  },
  {
    id: "neg-aws-env",
    path: "examples/aws.env",
    format: "env",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, akiaExample, M_ASSIGN, {
        key: "aws_access_key_id",
      }),
    ],
  },
  {
    id: "neg-sample-ts",
    path: "examples/sample.ts",
    format: "ts",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, akiaExample, M_ASSIGN, {
        key: "sampleAccessKeyId",
      }),
    ],
  },
  {
    id: "neg-values-yaml",
    path: "deploy/values.yaml",
    format: "yaml",
    cases: [
      hardNeg("placeholder-var", K_CRED, placeholderVar, M_ASSIGN, {
        key: "db_password",
      }),
      hardNeg("placeholder-mustache", K_CRED, placeholderMustache, M_ASSIGN, {
        key: "api_token",
      }),
    ],
  },
  {
    id: "neg-template-env",
    path: "examples/template.env",
    format: "env",
    cases: [
      hardNeg("placeholder-text", K_CRED, placeholderText, M_ASSIGN, {
        key: "api_key",
      }),
      hardNeg("changeme", K_CRED, changeMe, M_ASSIGN, {
        key: "db_password",
      }),
    ],
  },
  {
    id: "neg-dev-properties",
    path: "config/dev.properties",
    format: "properties",
    cases: [
      hardNeg("changeme", K_CRED, changeMe, M_ASSIGN, {
        key: "admin_password",
      }),
    ],
  },
  {
    id: "neg-hashes-json",
    path: "data/hashes.json",
    format: "json",
    cases: [
      hardNeg("sha256", K_CRED, sha256Hex, M_ASSIGN, {
        key: "sha256",
      }),
      hardNeg("uuid", K_CRED, uuid, M_ASSIGN, {
        key: "request_id",
      }),
      hardNeg("git-sha", K_CRED, gitSha, M_ASSIGN, {
        key: "commit",
      }),
    ],
  },
  {
    id: "neg-hashes-md",
    path: "docs/changelog-hashes.md",
    format: "md",
    cases: [
      hardNeg("git-sha", K_CRED, gitSha, M_ASSIGN, {
        key: "commit",
      }),
      hardNeg("sha256", K_CRED, sha256Hex, M_ASSIGN, {
        key: "sha256",
      }),
    ],
  },
  {
    id: "neg-card-md",
    path: "tests/card.md",
    format: "md",
    cases: [
      hardNeg("test-card", K_PERSONAL, testCard, M_PROSE, {
        template: "Documentation test card: {v}",
      }),
    ],
  },
  {
    id: "neg-card-json",
    path: "tests/card.json",
    format: "json",
    cases: [
      hardNeg("test-card", K_PERSONAL, testCard, M_ASSIGN, {
        key: "test_card",
      }),
    ],
  },
  {
    id: "neg-boundary-ts",
    path: "src/net/boundary.ts",
    format: "ts",
    cases: [
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, domainBoundary, M_ASSIGN, {
        key: "lookalike",
      }),
    ],
  },
  {
    id: "neg-boundary-yaml",
    path: "config/boundary.yaml",
    format: "yaml",
    cases: [
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, domainBoundary, M_ASSIGN, {
        key: "partner",
      }),
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, domainBoundary, M_ASSIGN, {
        key: "vendor",
      }),
    ],
  },
  {
    id: "neg-public-md",
    path: "docs/public-links.md",
    format: "md",
    cases: [
      hardNeg("domain-public", K_DOMAIN, domainPublic, M_PROSE, {
        template: "See {v}",
      }),
      hardNeg("domain-public", K_DOMAIN, domainPublic, M_PROSE, {
        template: "Reference: {v}",
      }),
    ],
  },
  {
    id: "neg-negation-md",
    path: "docs/negation.md",
    format: "md",
    cases: [
      hardNeg(
        "marker-negation",
        K_MARKER,
        "Этот документ не является коммерческой тайной.",
        M_PROSE,
      ),
    ],
  },
  {
    id: "neg-negation-txt",
    path: "docs/policy-note.txt",
    format: "txt",
    cases: [
      hardNeg(
        "marker-negation",
        K_MARKER,
        "This document is not a trade secret.",
        M_PROSE,
      ),
    ],
  },
  {
    id: "neg-stopwords-md",
    path: "docs/stopwords.md",
    format: "md",
    cases: [
      hardNeg("stopword-name", K_NAME, "Версия Пакета", M_PROSE, {
        template: "Release: {v}",
      }),
      hardNeg("stopword-name", K_NAME, "Ошибка Модуля", M_PROSE, {
        template: "Status: {v}",
      }),
    ],
  },
  {
    id: "neg-places-md",
    path: "docs/places.md",
    format: "md",
    cases: [
      hardNeg("place-name", K_NAME, "Красная Площадь", M_PROSE, {
        template: "Meeting point: {v}",
      }),
      hardNeg("place-name", K_NAME, "Тверская Застава", M_PROSE, {
        template: "Venue: {v}",
      }),
    ],
  },
  {
    id: "neg-vendors-md",
    path: "docs/vendors.md",
    format: "md",
    cases: [
      hardNeg("company-name", K_NAME, "Яндекс Маркет", M_PROSE, {
        template: "Marketplace: {v}",
      }),
      hardNeg("company-name", K_NAME, "Газпром Нефть", M_PROSE, {
        template: "Supplier: {v}",
      }),
    ],
  },
  {
    id: "neg-streets-md",
    path: "docs/streets.md",
    format: "md",
    cases: [
      hardNeg("street-name", K_NAME, "Новый Арбат", M_PROSE, {
        template: "Office street: {v}",
      }),
      hardNeg("street-name", K_NAME, "Садовая Кудринская", M_PROSE, {
        template: "Warehouse street: {v}",
      }),
    ],
  },
];

const CLEAN_FORMATS: readonly FormatName[] = [
  "ts",
  "py",
  "env",
  "yaml",
  "json",
  "properties",
  "tf",
  "sh",
  "md",
  "txt",
  "csv",
];
const CLEAN_COUNT = 25;
const CLEAN_FILES: readonly FileSpec[] = Array.from(
  { length: CLEAN_COUNT },
  (_, index): FileSpec => {
    const format = CLEAN_FORMATS[index % CLEAN_FORMATS.length] ?? "txt";
    const n = String(index + 1).padStart(2, "0");
    return {
      id: `clean-${n}`,
      path: `clean/module-${n}.${format}`,
      format,
      cases: [],
    };
  },
);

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
