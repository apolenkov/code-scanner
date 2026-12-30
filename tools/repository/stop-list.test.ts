// Stop-list gate: network checks cover product code and defaults. Private
// identifiers are checked in every tracked text file, including archives.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  decidePrivateIdentifiers,
  findPrivateIdentifierPathFindings,
  findPrivateIdentifierTextFindings,
  readPrivateIdentifiers,
  REQUIRE_PRIVATE_IDENTIFIERS_ENV,
  resolvePrivateIdentifiersLocation,
} from "./private-identifiers/private-identifiers.js";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");

const SKIPPED: readonly RegExp[] = [
  /(^|\/)(pnpm-lock\.yaml|\.gitleaksignore|\.env\.example)$/,
  /\.test\.[cm]?[jt]sx?$/,
  /^(openspec|packages\/e2e\/fixtures)\//,
  /^docs\/(adr|evidence)\//,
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
  "unpkg.com",
  "devin.ai",
  // The shared standard links the public manual of chezmoi.
  "www.chezmoi.io",
  // CODE_OF_CONDUCT.md cites the Contributor Covenant v2.1 specification.
  "www.contributor-covenant.org",
]);
const METADATA_IP = [169, 254, 169, 254].join(".");
const PRIVATE_IP = [172, 16, 1, 2].join(".");
const PRIVATE_IPV6 = "[fd00::1234]";
const ALLOWED_IPS = new Set(["0.0.0.0", METADATA_IP, "::1"]);
const EXAMPLE_IPV4_PREFIX =
  /^(?:127\.\d{1,3}\.\d{1,3}\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)\d{1,3}$/u;
const BINARY_ASSET = /\.(?:png|jpe?g|gif|ico|db|tar|gz)$/iu;
const LOCAL_ENV = /(^|\/)\.env(?!\.example$)/u;
const URL_HOST = /https?:\/\/(\[[\da-f:.]+\]|[a-z0-9][a-z0-9.-]*)/giu;
const IPV4_ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

const gitText = (args: readonly string[], input = ""): string =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", input });

const tracked = (): readonly string[] =>
  gitText(["ls-files", "-z"])
    .split("\0")
    .filter((path) => path !== "" && !LOCAL_ENV.test(path));

const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

const exported = (paths: readonly string[]): readonly string[] => {
  const attributes = gitText(
    ["check-attr", "-z", "--stdin", "export-ignore"],
    `${paths.join("\0")}\0`,
  ).split("\0");
  return paths.filter((_, index) => attributes[index * 3 + 2] !== "set");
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

const privateListLocation = resolvePrivateIdentifiersLocation(process.env, homedir(), ROOT);
const privateListPath = privateListLocation.path;
const requirePrivateList = process.env[REQUIRE_PRIVATE_IDENTIFIERS_ENV] === "1";
const skippedPrivateList =
  !existsSync(privateListPath) && !requirePrivateList && !privateListLocation.explicit
    ? decidePrivateIdentifiers({ status: "missing", path: privateListPath }, false)
    : undefined;
if (skippedPrivateList?.status === "skip") {
  console.log(`stop-list: ${skippedPrivateList.reason}`);
}

const identifierFindings = (path: string, identifiers: readonly string[]): readonly string[] => {
  const inPath = findPrivateIdentifierPathFindings(path, identifiers);
  if (inPath.length > 0) return inPath;
  return BINARY_ASSET.test(path)
    ? []
    : findPrivateIdentifierTextFindings(path, read(path), identifiers);
};

describe("stop-list", () => {
  it("has no network addresses outside the allowlist", () => {
    const found = tracked()
      .filter((path) => !SKIPPED.some((skip) => skip.test(path)))
      .flatMap((path) => findings(path, read(path)));
    expect(found).toEqual([]);
  });

  it.skipIf(skippedPrivateList !== undefined)("checks the private list when available", () => {
    const state = readPrivateIdentifiers(privateListPath, privateListLocation.explicit);
    const decision = decidePrivateIdentifiers(state, requirePrivateList);
    if (decision.status === "skip") throw new Error(decision.reason);
    const found = exported(tracked()).flatMap((file) => identifierFindings(file, decision.names));
    expect(found).toEqual([]);
  });
});

describe("stop-list addresses", () => {
  it("allows loopback and documentation addresses in plain text and URLs", () => {
    const hosts = ["[::1]:3000", "127.0.0.2", "0.0.0.0", METADATA_IP, "192.0.2.17"];
    const examples = [...hosts.map((host) => `http://${host}`), "198.51.100.42", "203.0.113.35"];
    expect(findings("example.md", examples.join("\n"))).toEqual([]);
    expect(findings("example.md", `http://${PRIVATE_IPV6}`)).toEqual(["host in example.md"]);
    expect(findings("example.md", PRIVATE_IP)).toEqual(["ip in example.md"]);
  });
});
