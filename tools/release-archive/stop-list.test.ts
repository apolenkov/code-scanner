// Stop-list gate: network checks cover product code and defaults. Private
// identifiers are checked in every tracked text file, including archives.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");

const SKIPPED: readonly RegExp[] = [
  /(^|\/)(pnpm-lock\.yaml|\.gitleaksignore|\.env\.example)$/,
  /\.test\.[cm]?[jt]sx?$/,
  /^(openspec|packages\/e2e\/fixtures)\//,
  /^docs\/(adr|evidence|design)\//,
  /\.(png|svg|jpg|gif|ico|db|tar|gz)$/,
];

const SYNTHETIC_SUFFIXES = [".example", ".invalid", ".test", ".localhost"];
const PUBLIC_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "example.com",
  "example.org",
  "github.com",
  "github",
  "raw.githubusercontent.com",
  "www.w3.org",
  "docs.oasis-open.org",
  "json.schemastore.org",
  "json-schema.org",
  "img.shields.io",
  "securityscorecards.dev",
  "api.securityscorecards.dev",
  "token.actions.githubusercontent.com",
  "docs.renovatebot.com",
  "unpkg.com",
  "devin.ai",
]);
const METADATA_IP = [169, 254, 169, 254].join(".");
const PRIVATE_IP = [172, 16, 1, 2].join(".");
const ALLOWED_IPS = new Set(["0.0.0.0", METADATA_IP, "::1"]);
const EXAMPLE_IPV4_PREFIX =
  /^(?:127\.\d{1,3}\.\d{1,3}\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)\d{1,3}$/u;
const BINARY_ASSET = /\.(?:png|jpe?g|gif|ico|db|tar|gz)$/iu;
const LOCAL_ENV = /(^|\/)\.env(?!\.example$)/u;
const PRIVATE_IDENTIFIER_FILE = "tools/private-identifiers.json";
const URL_HOST = /https?:\/\/(\[[\da-f:.]+\]|[a-z0-9][a-z0-9.-]*)/giu;
const IPV4_ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

const gitText = (args: readonly string[], input = ""): string =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", input });

const tracked = (): readonly string[] =>
  gitText(["ls-files", "-z"])
    .split("\0")
    .filter((path) => path !== "" && !LOCAL_ENV.test(path));

const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

const readPrivateIdentifiers = (): ReadonlySet<string> | undefined => {
  if (!existsSync(join(ROOT, PRIVATE_IDENTIFIER_FILE))) return undefined;
  const raw: unknown = JSON.parse(read(PRIVATE_IDENTIFIER_FILE));
  if (!Array.isArray(raw)) throw new TypeError("Expected a private identifier list");
  const names: readonly unknown[] = raw;
  return new Set(
    names.map((name) => {
      if (typeof name !== "string" || name.trim() === "")
        throw new TypeError("Expected a nonempty private identifier");
      return name.toLowerCase();
    }),
  );
};

const exported = (paths: readonly string[]): readonly string[] => {
  const attributes = gitText(
    ["check-attr", "-z", "--stdin", "export-ignore"],
    `${paths.join("\0")}\0`,
  ).split("\0");
  return paths.filter((_, index) => attributes[index * 3 + 2] !== "set");
};

interface PrefixInput {
  readonly parts: readonly string[];
  readonly index: number;
  readonly current: string;
  readonly maxLength: number;
}

const prefixesFrom = ({ parts, index, current, maxLength }: PrefixInput): readonly string[] => {
  if (index >= parts.length) return [];
  const candidate = `${current}${parts[index] ?? ""}`;
  if (candidate.length > maxLength) return [];
  const rest = prefixesFrom({ parts, index: index + 1, current: candidate, maxLength });
  return [candidate, ...rest];
};

const wordHasPrivateIdentifier = (
  word: string,
  names: ReadonlySet<string>,
  maxLength: number,
): boolean => {
  const parts = word.split(/[-_./ ]+/u);
  return parts.some((_, start) =>
    prefixesFrom({ parts, index: start, current: "", maxLength }).some((candidate) =>
      names.has(candidate),
    ),
  );
};

const hasPrivateIdentifier = (text: string, identifiers: ReadonlySet<string>): boolean => {
  const names = new Set([...identifiers].map((name) => name.replaceAll(/[-_./ ]/gu, "")));
  const maxLength = Math.max(0, ...[...names].map((name) => name.length));
  const words = new Set(text.toLowerCase().match(/[a-z0-9]+(?:[-_./ ]+[a-z0-9]+)*/gu) ?? []);
  // Keys and package paths can surround a private name with other parts.
  return [...words].some((word) => wordHasPrivateIdentifier(word, names, maxLength));
};

const ipAllowed = (ip: string): boolean => ALLOWED_IPS.has(ip) || EXAMPLE_IPV4_PREFIX.test(ip);

const hostAllowed = (host: string): boolean => {
  const lower = host.toLowerCase();
  return (
    ipAllowed(lower) ||
    PUBLIC_HOSTS.has(lower) ||
    SYNTHETIC_SUFFIXES.some((suffix) => lower.endsWith(suffix)) ||
    [...PUBLIC_HOSTS].some((allowed) => lower.endsWith(`.${allowed}`))
  );
};

const hostFindings = (path: string, text: string): readonly string[] =>
  [...text.matchAll(URL_HOST)]
    .filter((match) => {
      const host = match[1] ?? "";
      // Bare words in URL-shaped examples ("https://user@...") have no dot.
      return (
        (host.includes(".") || host.startsWith("[")) &&
        !hostAllowed(host.replaceAll(/^\[|\]$/gu, ""))
      );
    })
    .map(() => `host in ${path}`);

const ipFindings = (path: string, text: string): readonly string[] =>
  [...text.matchAll(IPV4_ADDRESS)]
    .filter((match) => !ipAllowed(match[0]))
    .map(() => `ip in ${path}`);

const findings = (path: string, text: string): readonly string[] => [
  ...hostFindings(path, text),
  ...ipFindings(path, text),
];

const privateIdentifiers = readPrivateIdentifiers();

describe("stop-list", () => {
  it("has no network addresses outside the allowlist", () => {
    const found = tracked()
      .filter((path) => !SKIPPED.some((skip) => skip.test(path)))
      .flatMap((path) => findings(path, read(path)));
    expect(found).toEqual([]);
  });

  it.skipIf(privateIdentifiers === undefined)("checks the private list when available", () => {
    if (privateIdentifiers === undefined) return;
    const found = exported(tracked()).filter(
      (path) =>
        hasPrivateIdentifier(path, privateIdentifiers) ||
        (!BINARY_ASSET.test(path) && hasPrivateIdentifier(read(path), privateIdentifiers)),
    );
    expect(found).toEqual([]);
  });
});

describe("stop-list identifiers", () => {
  it("recognizes identifiers in environment keys and package paths", () => {
    const names = new Set(["samplegateway", "sample_schema"]);
    expect(hasPrivateIdentifier("SAMPLEGATEWAY_API_KEY=", names)).toBe(true);
    expect(hasPrivateIdentifier("archive/Sample_Schema/flow.pkb", names)).toBe(true);
    expect(hasPrivateIdentifier("sql/PREFIX_SAMPLE_SCHEMA_FLOW.pkb", names)).toBe(true);
    expect(hasPrivateIdentifier("archive/sample-schema/flow.sql", names)).toBe(true);
    expect(hasPrivateIdentifier("PREFIX_SAMPLESCHEMA_FLOW", names)).toBe(true);
    expect(hasPrivateIdentifier("sample-gateway.example", names)).toBe(true);
    expect(hasPrivateIdentifier("Sample Schema", names)).toBe(true);
    expect(hasPrivateIdentifier("sample.schema.example", names)).toBe(true);
    expect(hasPrivateIdentifier("archive/sample/schema/flow.sql", names)).toBe(true);
    expect(hasPrivateIdentifier("sampleschematics", names)).toBe(false);
    expect(hasPrivateIdentifier("anonymization gateway", names)).toBe(false);
  });
});

describe("stop-list addresses", () => {
  it("allows loopback and documentation addresses in plain text and URLs", () => {
    const examples = [
      "http://[::1]:3000",
      "http://127.0.0.2",
      "http://0.0.0.0",
      `http://${METADATA_IP}`,
      "http://192.0.2.17",
      "198.51.100.42",
      "203.0.113.35",
    ];
    expect(findings("example.md", examples.join("\n"))).toEqual([]);
    expect(findings("example.md", "http://[fd00::1234]")).toEqual(["host in example.md"]);
    expect(findings("example.md", PRIVATE_IP)).toEqual(["ip in example.md"]);
  });
});
