// Stop-list gate: network checks cover product code and defaults. Private
// identifiers are checked in every tracked text file, including archives.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  decidePrivateIdentifiers,
  findPrivateIdentifierPathFindings,
  findPrivateIdentifierPositions,
  formatPrivateIdentifierFinding,
  parsePrivateIdentifiers,
  PRIVATE_IDENTIFIERS_ENV,
  readPrivateIdentifiers,
  redactPrivateIdentifiers,
  REQUIRE_PRIVATE_IDENTIFIERS_ENV,
  resolvePrivateIdentifiersPath,
} from "./private-identifiers/private-identifiers.js";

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

const privateListPath = resolvePrivateIdentifiersPath(process.env, homedir(), ROOT);
const requirePrivateList = process.env[REQUIRE_PRIVATE_IDENTIFIERS_ENV] === "1";
const skippedPrivateList =
  !existsSync(privateListPath) && !requirePrivateList
    ? decidePrivateIdentifiers({ status: "missing", path: privateListPath }, false)
    : undefined;
if (skippedPrivateList?.status === "skip") {
  console.log(`stop-list: ${skippedPrivateList.reason}`);
}

const findingsAt = (
  path: string,
  text: string,
  identifiers: readonly string[],
): readonly string[] =>
  findPrivateIdentifierPositions(text, identifiers).map((position) =>
    formatPrivateIdentifierFinding(path, position),
  );

const identifierFindings = (path: string, identifiers: readonly string[]): readonly string[] => {
  const inPath = findPrivateIdentifierPathFindings(path, identifiers);
  if (inPath.length > 0) return inPath;
  return BINARY_ASSET.test(path) ? [] : findingsAt(path, read(path), identifiers);
};

describe("stop-list", () => {
  it("has no network addresses outside the allowlist", () => {
    const found = tracked()
      .filter((path) => !SKIPPED.some((skip) => skip.test(path)))
      .flatMap((path) => findings(path, read(path)));
    expect(found).toEqual([]);
  });

  it.skipIf(skippedPrivateList !== undefined)("checks the private list when available", () => {
    const state = readPrivateIdentifiers(privateListPath);
    const decision = decidePrivateIdentifiers(state, requirePrivateList);
    if (decision.status === "skip") throw new Error(decision.reason);
    const found = exported(tracked()).flatMap((file) => identifierFindings(file, decision.names));
    expect(found).toEqual([]);
  });
});

describe("stop-list identifiers", () => {
  it("recognizes identifiers in environment keys and package paths", () => {
    const names = ["samplegateway", "sample_schema"];
    expect(findPrivateIdentifierPositions("SAMPLEGATEWAY_API_KEY=", names)).toEqual([1]);
    expect(findPrivateIdentifierPositions("archive/Sample_Schema/flow.pkb", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("sql/PREFIX_SAMPLE_SCHEMA_FLOW.pkb", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("archive/sample-schema/flow.sql", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("PREFIX_SAMPLESCHEMA_FLOW", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("sample-gateway.example", names)).toEqual([1]);
    expect(findPrivateIdentifierPositions("Sample Schema", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("sample.schema.example", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("archive/sample/schema/flow.sql", names)).toEqual([2]);
    expect(findPrivateIdentifierPositions("sampleschematics", names)).toEqual([]);
    expect(findPrivateIdentifierPositions("anonymization gateway", names)).toEqual([]);
    expect(
      findPrivateIdentifierPositions("Sample Schema", ["sample_schema", "sample.schema"]),
    ).toEqual([1, 2]);
  });
});

const writeList = (directory: string, content: string): string => {
  const path = join(directory, "private-identifiers.json");
  writeFileSync(path, content);
  return path;
};

const withTemporaryDirectory = <T>(run: (directory: string) => T): T => {
  const directory = mkdtempSync(join(tmpdir(), "stop-list-"));
  try {
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

it("uses the environment path before the home config directory", () => {
  const home = "/home/example";
  const defaultPath = join(home, ".config", "code-scanner", "private-identifiers.json");
  expect(resolvePrivateIdentifiersPath({}, home)).toBe(defaultPath);
  expect(resolvePrivateIdentifiersPath({ [PRIVATE_IDENTIFIERS_ENV]: " " }, home)).toBe(defaultPath);
  expect(
    resolvePrivateIdentifiersPath({ [PRIVATE_IDENTIFIERS_ENV]: "/lists/names.json" }, home),
  ).toBe("/lists/names.json");
});

it("expands the environment path and its symlink through realpath", () => {
  withTemporaryDirectory((directory) => {
    const repository = join(directory, "repository");
    mkdirSync(repository);
    const listPath = writeList(directory, '["fictitiouswidget"]');
    const linkedPath = join(directory, "linked.json");
    symlinkSync(listPath, linkedPath);
    const expected = realpathSync(listPath);
    expect(
      resolvePrivateIdentifiersPath({ [PRIVATE_IDENTIFIERS_ENV]: listPath }, directory, repository),
    ).toBe(expected);
    expect(
      resolvePrivateIdentifiersPath(
        { [PRIVATE_IDENTIFIERS_ENV]: linkedPath },
        directory,
        repository,
      ),
    ).toBe(expected);
  });
});

it("rejects a list inside the repository directly and through a symlink", () => {
  withTemporaryDirectory((directory) => {
    const repository = join(directory, "repository");
    mkdirSync(repository);
    const insidePath = writeList(repository, '["fictitiouswidget"]');
    expect(() =>
      resolvePrivateIdentifiersPath(
        { [PRIVATE_IDENTIFIERS_ENV]: insidePath },
        directory,
        repository,
      ),
    ).toThrow(/outside the repository/);
    const linkedPath = join(directory, "linked-inside.json");
    symlinkSync(insidePath, linkedPath);
    expect(() =>
      resolvePrivateIdentifiersPath(
        { [PRIVATE_IDENTIFIERS_ENV]: linkedPath },
        directory,
        repository,
      ),
    ).toThrow(/outside the repository/);
  });
});

it("rejects a link placed in the repository and keeps paths out of the error", () => {
  withTemporaryDirectory((directory) => {
    const repository = join(directory, "fictitiouswidget");
    mkdirSync(repository);
    const linkedPath = join(repository, "linked-outside.json");
    symlinkSync(writeList(directory, '["fictitiouswidget"]'), linkedPath);
    const resolveLinked = (): string =>
      resolvePrivateIdentifiersPath(
        { [PRIVATE_IDENTIFIERS_ENV]: linkedPath },
        directory,
        repository,
      );
    expect(resolveLinked).toThrow(/outside the repository/);
    expect(resolveLinked).not.toThrow(/fictitiouswidget/);
  });
});

it("skips a missing file with a clear reason", () => {
  withTemporaryDirectory((directory) => {
    const path = join(directory, "missing.json");
    const state = readPrivateIdentifiers(path);
    expect(state).toEqual({ status: "missing", path });
    const decision = decidePrivateIdentifiers(state, false);
    expect(decision).toMatchObject({ status: "skip", path });
    if (decision.status !== "skip") return;
    expect(decision.reason).toContain(path);
    expect(decision.reason).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(decision.reason).toContain(REQUIRE_PRIVATE_IDENTIFIERS_ENV);
  });
});

it("fails a missing file when the list is required", () => {
  withTemporaryDirectory((directory) => {
    const path = join(directory, "missing.json");
    const state = readPrivateIdentifiers(path);
    expect(() => decidePrivateIdentifiers(state, true)).toThrow(path);
    expect(() => decidePrivateIdentifiers(state, true)).toThrow(REQUIRE_PRIVATE_IDENTIFIERS_ENV);
  });
});

it.each([
  ["invalid JSON", '["fictitiouswidget"', /invalid JSON/],
  ["a non-array JSON value", '{"name":"fictitiouswidget"}', /array/],
  ["a blank entry", '["fictitiouswidget",""]', /item 2/],
  ["a non-string entry", '["fictitiouswidget",42]', /item 2/],
] as const)("rejects a broken file: %s", (_label, content, expected) => {
  withTemporaryDirectory((directory) => {
    const path = writeList(directory, content);
    expect(() => parsePrivateIdentifiers(path, readFileSync(path, "utf8"))).toThrow(expected);
    try {
      parsePrivateIdentifiers(path, readFileSync(path, "utf8"));
    } catch (error) {
      expect(String(error)).not.toContain("fictitiouswidget");
    }
  });
});

it("rejects an empty list", () => {
  withTemporaryDirectory((directory) => {
    const path = writeList(directory, "[]");
    expect(() => readPrivateIdentifiers(path)).toThrow(/empty/);
  });
});

it("reports the matching path and list position without the name", () => {
  withTemporaryDirectory((directory) => {
    const listPath = writeList(directory, '["fictitiouswidget","sample_schema"]');
    const state = readPrivateIdentifiers(listPath);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(decidePrivateIdentifiers(state, false)).toEqual(state);
    const file = join(directory, "notes.md");
    writeFileSync(file, "SQL PREFIX_SAMPLE_SCHEMA_FLOW.pkb\n");
    const positions = findPrivateIdentifierPositions(readFileSync(file, "utf8"), state.names);
    expect(positions).toEqual([2]);
    const reported = positions.map((position) =>
      formatPrivateIdentifierFinding("docs/notes.md", position),
    );
    expect(reported).toEqual(["private identifier #2 in docs/notes.md"]);
    expect(reported.join("\n")).not.toContain("sample_schema");
  });
});

it("redacts a private identifier that occurs in a file or folder path", () => {
  withTemporaryDirectory((directory) => {
    const listPath = writeList(directory, '["fictitiouswidget","sample_schema"]');
    const state = readPrivateIdentifiers(listPath);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(redactPrivateIdentifiers("archive/fictitiouswidget/notes.md", state.names)).toBe(
      "archive/<redacted>/notes.md",
    );
    const reported = [
      ...findPrivateIdentifierPathFindings("archive/fictitiouswidget/notes.md", state.names),
      ...findPrivateIdentifierPathFindings("archive/notes-sample_schema.md", state.names),
    ];
    expect(reported).toEqual([
      "private identifier #1 in archive/<redacted>/notes.md",
      "private identifier #2 in archive/notes-<redacted>.md",
    ]);
    let failure = "";
    try {
      expect(reported).toEqual([]);
    } catch (error) {
      failure = String(error);
    }
    expect(failure).not.toBe("");
    expect(failure).not.toContain("fictitiouswidget");
    expect(failure).not.toContain("sample_schema");
  });
});

it("reports nothing for clean content", () => {
  withTemporaryDirectory((directory) => {
    const listPath = writeList(directory, '["fictitiouswidget"]');
    const state = readPrivateIdentifiers(listPath);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    const file = join(directory, "clean.md");
    writeFileSync(file, "Synthetic text without private names.\n");
    expect(findPrivateIdentifierPositions(readFileSync(file, "utf8"), state.names)).toEqual([]);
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
