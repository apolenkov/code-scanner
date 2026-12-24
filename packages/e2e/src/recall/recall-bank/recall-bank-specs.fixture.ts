// Positive file specs: credentials, domains, markers, names and placement axes.

import {
  cred,
  credBlock,
  credOss,
  credPi,
  domain,
  ENC_WINDOWS,
  F_API_KEY_ASSIGN,
  F_AWS_AKIA,
  F_FIO_FULL,
  F_FIO_INITIALS_SURNAME,
  F_FIO_LATIN,
  F_FIO_SURNAME_INITIALS,
  F_FIO_YO,
  F_GITHUB_PAT_CLASSIC,
  F_GITHUB_PAT_FINE,
  F_MARKER_EN,
  F_MARKER_RU,
  F_PEM_PRIVATE_KEY,
  F_URL_USERPASS,
  fio,
  fioPi,
  K_DOMAIN,
  K_NAME,
  M_ASSIGN,
  M_COMMENT,
  marker,
  MARKER_EN_PROPRIETARY,
  MARKER_EN_SECRET,
  MARKER_EN_SPACED,
  MARKER_EN_UPPER,
  MARKER_RU,
  MARKER_RU_INTERNAL,
  MARKER_RU_LONG,
  MARKER_RU_OFFICIAL,
  MARKER_RU_STRICT_SPACED,
  MARKER_RU_UPPER,
  mk,
} from "./recall-bank-cases.fixture.js";
import type { FileSpec } from "./recall-bank-formats.fixture.js";
import { BOTH } from "./recall-bank-formats.fixture.js";
import {
  akia,
  apiKeyValue,
  base64Secret,
  connString,
  domainDeep,
  domainEmail,
  domainHostPort,
  domainTest,
  domainTestUrl,
  domainUpper,
  domainUrl,
  fioFull,
  fioHyphen,
  fioInitialsSurname,
  fioLatin,
  fioSurnameInitials,
  fioYo,
  githubClassic,
  githubFine,
  gitlabPat,
  jwt,
  lowEntropyPassword,
  pem,
  slackBot,
  urlUserPass,
} from "./recall-bank-recipes.fixture.js";

/* ── The v1 file table ── */

export const CREDENTIAL_FILES: readonly FileSpec[] = [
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
    cases: [cred(F_AWS_AKIA, akia, "awsAccessKeyId"), cred("slack-bot", slackBot, "slackBotToken")],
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
      credPi(F_URL_USERPASS, urlUserPass, "clone_url"),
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
    cases: [cred(F_GITHUB_PAT_FINE, githubFine, "github_token"), cred("jwt", jwt, "session_token")],
  },
  {
    id: "cred-session-env",
    path: "config/session.env",
    format: "env",
    cases: [cred("jwt", jwt, "auth_token"), cred(F_GITHUB_PAT_FINE, githubFine, "pat")],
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
    cases: [credPi("conn-string", connString, "db_url")],
  },
  {
    id: "cred-connect-py",
    path: "src/db/connect.py",
    format: "py",
    cases: [
      credPi("conn-string", connString, "DATABASE_URL"),
      credPi(F_URL_USERPASS, urlUserPass, "MIRROR_URL"),
    ],
  },
  {
    id: "cred-fetch-sh",
    path: "scripts/fetch.sh",
    format: "sh",
    cases: [credPi(F_URL_USERPASS, urlUserPass, "artifact_url")],
  },
  {
    id: "cred-encoded-ts",
    path: "src/obf/encoded.ts",
    format: "ts",
    cases: [credPi("base64-secret", base64Secret, "payloadB64")],
  },
  {
    id: "cred-legacy-yaml",
    path: "config/legacy.yaml",
    format: "yaml",
    cases: [
      credPi("base64-secret", base64Secret, "payload_b64"),
      credPi("low-entropy-password", lowEntropyPassword, "service_password"),
    ],
  },
  {
    id: "cred-seed-py",
    path: "src/users/seed.py",
    format: "py",
    cases: [credPi("low-entropy-password", lowEntropyPassword, "ADMIN_PASSWORD")],
  },
];

export const DOMAIN_FILES: readonly FileSpec[] = [
  {
    id: "dom-endpoints-ts",
    path: "src/net/endpoints.ts",
    format: "ts",
    cases: [
      mk("domain-url", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainUrl,
        mode: M_ASSIGN,
        key: "apiBase",
      }),
      mk("domain-hostport", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainHostPort,
        mode: M_ASSIGN,
        key: "dbHost",
      }),
    ],
  },
  {
    id: "dom-hosts-yaml",
    path: "config/hosts.yaml",
    format: "yaml",
    cases: [
      mk("domain-subdomain", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainDeep,
        mode: M_ASSIGN,
        key: "upstream",
      }),
      mk("domain-hostport", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainHostPort,
        mode: M_ASSIGN,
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
      mk("domain-test", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainTest,
        mode: M_ASSIGN,
        key: "stand_host",
      }),
      mk("domain-test-url", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainTestUrl,
        mode: M_ASSIGN,
        key: "stand_health",
      }),
    ],
  },
  {
    id: "dom-proxy-py",
    path: "src/proxy.py",
    format: "py",
    cases: [
      mk("domain-url", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainUrl,
        mode: M_ASSIGN,
        key: "GATEWAY",
      }),
      mk("domain-email", K_DOMAIN, {
        expectedBy: BOTH,
        value: domainEmail,
        mode: M_ASSIGN,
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

export const MARKER_FILES: readonly FileSpec[] = [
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

export const NAME_FILES: readonly FileSpec[] = [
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
      mk(F_FIO_FULL, K_NAME, { expectedBy: BOTH, value: fioFull, mode: M_ASSIGN, key: "owner" }),
      mk("fio-hyphen", K_NAME, {
        expectedBy: BOTH,
        value: fioHyphen,
        mode: M_ASSIGN,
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
      mk(F_FIO_FULL, K_NAME, { expectedBy: BOTH, value: fioFull, mode: M_COMMENT }),
      mk(F_FIO_YO, K_NAME, { expectedBy: BOTH, value: fioYo, mode: M_COMMENT }),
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
      fioPi(F_FIO_LATIN, fioLatin, "Maintainer: {v}"),
      fioPi(F_FIO_LATIN, fioLatin, "Reviewer: {v}"),
    ],
  },
  {
    id: "name-contacts-en",
    path: "data/contacts-en.csv",
    format: "csv",
    cases: [
      fioPi(F_FIO_LATIN, fioLatin, "401,{v},support"),
      fioPi(F_FIO_LATIN, fioLatin, "402,{v},support"),
    ],
  },
];

export const AXIS_FILES: readonly FileSpec[] = [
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
    cases: [credOss(F_AWS_AKIA, akia, "late_access_key_id")],
  },
  {
    id: "axis-binary",
    path: "blobs/archive.bin",
    format: "bin",
    encoding: "binary",
    layout: "binary",
    // Staged as `archive.bin.codescan.txt`: the default gitleaks allowlist
    // skips `.bin` paths, the staging rename gets the file scanned.
    cases: [credOss(F_AWS_AKIA, akia, "embedded_access_key_id")],
  },
  {
    id: "axis-binary-neutral",
    path: "blobs/archive.dat",
    format: "bin",
    encoding: "binary",
    layout: "binary",
    cases: [credOss(F_AWS_AKIA, akia, "embedded_access_key_id")],
  },
  {
    // A stored zip: gitleaks opens it with --max-archive-depth 2.
    id: "axis-archive-zip",
    path: "blobs/bundle.zip",
    format: "bin",
    encoding: "binary",
    layout: "zip",
    cases: [credOss(F_AWS_AKIA, akia, "bundled_access_key_id")],
  },
  {
    // A docx is a zip under a name gitleaks does not unpack: staged as .docx.zip.
    id: "axis-archive-docx",
    path: "blobs/report.docx",
    format: "bin",
    encoding: "binary",
    layout: "docx",
    cases: [credOss(F_AWS_AKIA, akia, "document_access_key_id")],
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
