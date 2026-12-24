// Solo coverage, hard negative and clean file specs.

import type { FindingKind } from "@codescan/core";

import {
  F_AWS_EXAMPLE_SUFFIX,
  F_DOMAIN_BOUNDARY,
  hardNeg,
  K_CORP,
  K_CRED,
  K_DOMAIN,
  K_MARKER,
  K_NAME,
  K_PERSONAL,
  M_ASSIGN,
  M_PROSE,
  mk,
} from "./recall-bank-cases.fixture.js";
import type { FileSpec, FormatName } from "./recall-bank-formats.fixture.js";
import { PI } from "./recall-bank-formats.fixture.js";
import type { Recipe } from "./recall-bank-recipes.fixture.js";
import {
  address,
  akiaExample,
  birthDate,
  changeMe,
  csAcquisition,
  csForecast,
  csPricing,
  csRestructuring,
  csRoadmap,
  csSupplier,
  domainBoundary,
  domainPublic,
  gitSha,
  inn,
  passport,
  personalEmail,
  phone,
  placeholderMustache,
  placeholderText,
  placeholderVar,
  sha256Hex,
  snils,
  testCard,
  uuid,
} from "./recall-bank-recipes.fixture.js";

type SoloEntry = readonly [family: string, kind: FindingKind, value: Recipe, label: string];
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
const SOLO_FORMATS: readonly FormatName[] = ["md", "txt", "yaml", "json", "csv", "properties"];
const PROSE_FORMATS: ReadonlySet<FormatName> = new Set(["md", "txt", "csv"]);

/** 26 files that hold exactly one Pi-only case each. */
export const SOLO_FILES: readonly FileSpec[] = [0, 1].flatMap((round) =>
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
          ? mk(family, kind, {
              expectedBy: PI,
              value: value,
              mode: M_PROSE,
              template: format === "csv" ? `${String(n)},{v},note` : `${label}: {v}`,
            })
          : mk(family, kind, {
              expectedBy: PI,
              value: value,
              mode: M_ASSIGN,
              key: family.replaceAll("-", "_"),
            }),
      ],
    };
  }),
);

export const HARD_NEG_FILES: readonly FileSpec[] = [
  {
    id: "neg-aws-docs-md",
    path: "examples/aws-docs.md",
    format: "md",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, {
        value: akiaExample,
        mode: M_ASSIGN,
        key: "aws_access_key_id",
      }),
    ],
  },
  {
    id: "neg-aws-env",
    path: "examples/aws.env",
    format: "env",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, {
        value: akiaExample,
        mode: M_ASSIGN,
        key: "aws_access_key_id",
      }),
    ],
  },
  {
    id: "neg-sample-ts",
    path: "examples/sample.ts",
    format: "ts",
    cases: [
      hardNeg(F_AWS_EXAMPLE_SUFFIX, K_CRED, {
        value: akiaExample,
        mode: M_ASSIGN,
        key: "sampleAccessKeyId",
      }),
    ],
  },
  {
    id: "neg-values-yaml",
    path: "deploy/values.yaml",
    format: "yaml",
    cases: [
      hardNeg("placeholder-var", K_CRED, {
        value: placeholderVar,
        mode: M_ASSIGN,
        key: "db_password",
      }),
      hardNeg("placeholder-mustache", K_CRED, {
        value: placeholderMustache,
        mode: M_ASSIGN,
        key: "api_token",
      }),
    ],
  },
  {
    id: "neg-template-env",
    path: "examples/template.env",
    format: "env",
    cases: [
      hardNeg("placeholder-text", K_CRED, {
        value: placeholderText,
        mode: M_ASSIGN,
        key: "api_key",
      }),
      hardNeg("changeme", K_CRED, { value: changeMe, mode: M_ASSIGN, key: "db_password" }),
    ],
  },
  {
    id: "neg-dev-properties",
    path: "config/dev.properties",
    format: "properties",
    cases: [
      hardNeg("changeme", K_CRED, { value: changeMe, mode: M_ASSIGN, key: "admin_password" }),
    ],
  },
  {
    id: "neg-hashes-json",
    path: "data/hashes.json",
    format: "json",
    cases: [
      hardNeg("sha256", K_CRED, { value: sha256Hex, mode: M_ASSIGN, key: "sha256" }),
      hardNeg("uuid", K_CRED, { value: uuid, mode: M_ASSIGN, key: "request_id" }),
      hardNeg("git-sha", K_CRED, { value: gitSha, mode: M_ASSIGN, key: "commit" }),
    ],
  },
  {
    id: "neg-hashes-md",
    path: "docs/changelog-hashes.md",
    format: "md",
    cases: [
      hardNeg("git-sha", K_CRED, { value: gitSha, mode: M_ASSIGN, key: "commit" }),
      hardNeg("sha256", K_CRED, { value: sha256Hex, mode: M_ASSIGN, key: "sha256" }),
    ],
  },
  {
    id: "neg-card-md",
    path: "tests/card.md",
    format: "md",
    cases: [
      hardNeg("test-card", K_PERSONAL, {
        value: testCard,
        mode: M_PROSE,
        template: "Documentation test card: {v}",
      }),
    ],
  },
  {
    id: "neg-card-json",
    path: "tests/card.json",
    format: "json",
    cases: [
      hardNeg("test-card", K_PERSONAL, { value: testCard, mode: M_ASSIGN, key: "test_card" }),
    ],
  },
  {
    id: "neg-boundary-ts",
    path: "src/net/boundary.ts",
    format: "ts",
    cases: [
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, {
        value: domainBoundary,
        mode: M_ASSIGN,
        key: "lookalike",
      }),
    ],
  },
  {
    id: "neg-boundary-yaml",
    path: "config/boundary.yaml",
    format: "yaml",
    cases: [
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, {
        value: domainBoundary,
        mode: M_ASSIGN,
        key: "partner",
      }),
      hardNeg(F_DOMAIN_BOUNDARY, K_DOMAIN, {
        value: domainBoundary,
        mode: M_ASSIGN,
        key: "vendor",
      }),
    ],
  },
  {
    id: "neg-public-md",
    path: "docs/public-links.md",
    format: "md",
    cases: [
      hardNeg("domain-public", K_DOMAIN, {
        value: domainPublic,
        mode: M_PROSE,
        template: "See {v}",
      }),
      hardNeg("domain-public", K_DOMAIN, {
        value: domainPublic,
        mode: M_PROSE,
        template: "Reference: {v}",
      }),
    ],
  },
  {
    id: "neg-negation-md",
    path: "docs/negation.md",
    format: "md",
    cases: [
      hardNeg("marker-negation", K_MARKER, {
        value: "Этот документ не является коммерческой тайной.",
        mode: M_PROSE,
      }),
    ],
  },
  {
    id: "neg-negation-txt",
    path: "docs/policy-note.txt",
    format: "txt",
    cases: [
      hardNeg("marker-negation", K_MARKER, {
        value: "This document is not a trade secret.",
        mode: M_PROSE,
      }),
    ],
  },
  {
    id: "neg-stopwords-md",
    path: "docs/stopwords.md",
    format: "md",
    cases: [
      hardNeg("stopword-name", K_NAME, {
        value: "Версия Пакета",
        mode: M_PROSE,
        template: "Release: {v}",
      }),
      hardNeg("stopword-name", K_NAME, {
        value: "Ошибка Модуля",
        mode: M_PROSE,
        template: "Status: {v}",
      }),
    ],
  },
  {
    id: "neg-places-md",
    path: "docs/places.md",
    format: "md",
    cases: [
      hardNeg("place-name", K_NAME, {
        value: "Красная Площадь",
        mode: M_PROSE,
        template: "Meeting point: {v}",
      }),
      hardNeg("place-name", K_NAME, {
        value: "Тверская Застава",
        mode: M_PROSE,
        template: "Venue: {v}",
      }),
    ],
  },
  {
    id: "neg-vendors-md",
    path: "docs/vendors.md",
    format: "md",
    cases: [
      hardNeg("company-name", K_NAME, {
        value: "Яндекс Маркет",
        mode: M_PROSE,
        template: "Marketplace: {v}",
      }),
      hardNeg("company-name", K_NAME, {
        value: "Газпром Нефть",
        mode: M_PROSE,
        template: "Supplier: {v}",
      }),
    ],
  },
  {
    id: "neg-streets-md",
    path: "docs/streets.md",
    format: "md",
    cases: [
      hardNeg("street-name", K_NAME, {
        value: "Новый Арбат",
        mode: M_PROSE,
        template: "Office street: {v}",
      }),
      hardNeg("street-name", K_NAME, {
        value: "Садовая Кудринская",
        mode: M_PROSE,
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
export const CLEAN_FILES: readonly FileSpec[] = Array.from(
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
