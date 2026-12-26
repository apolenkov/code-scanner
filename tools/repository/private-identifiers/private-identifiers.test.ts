// Private identifier list parsing, locations and matching unit tests.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  decidePrivateIdentifiers,
  findPrivateIdentifierOccurrences,
  findPrivateIdentifierPathFindings,
  findPrivateIdentifierPositions,
  findPrivateIdentifierTextFindings,
  formatPrivateIdentifierFinding,
  parsePrivateIdentifiers,
  PRIVATE_IDENTIFIERS_ENV,
  readPrivateIdentifiers,
  redactPrivateIdentifiers,
  REQUIRE_PRIVATE_IDENTIFIERS_ENV,
  resolvePrivateIdentifiersLocation,
  resolvePrivateIdentifiersPath,
} from "./private-identifiers.js";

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

const writeList = (
  directory: string,
  content: string,
  fileName = "private-identifiers.json",
): string => {
  const path = join(directory, fileName);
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

const captureError = (run: () => unknown): Error => {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new TypeError("expected an Error", { cause: error });
  }
  throw new Error("expected an error");
};

const valueTexts = (value: unknown, depth: number): readonly string[] => {
  if (value === undefined || depth > 8) return [];
  if (value instanceof Error) {
    return [String(value), value.message, value.stack ?? "", ...valueTexts(value.cause, depth + 1)];
  }
  if (typeof value === "object" && value !== null) return [JSON.stringify(value)];
  return typeof value === "string" ? [value] : [];
};

const failureText = (run: () => unknown): string => String(captureError(run));

const expectHiddenFailure = (run: () => unknown, label: string): string => {
  const error = captureError(run);
  for (const text of valueTexts(error, 0)) expect(text).not.toContain(label);
  return error.message;
};

it("uses the environment path before the home config directory", () => {
  const home = "/home/example";
  const defaultPath = join(home, ".config", "code-scanner", "private-identifiers.json");
  expect(resolvePrivateIdentifiersPath({}, home)).toBe(defaultPath);
  expect(resolvePrivateIdentifiersPath({ [PRIVATE_IDENTIFIERS_ENV]: " " }, home)).toBe(defaultPath);
  expect(
    resolvePrivateIdentifiersPath({ [PRIVATE_IDENTIFIERS_ENV]: "/lists/names.json" }, home),
  ).toBe("/lists/names.json");
  expect(resolvePrivateIdentifiersLocation({}, home)).toEqual({
    path: defaultPath,
    explicit: false,
  });
  expect(resolvePrivateIdentifiersLocation({ [PRIVATE_IDENTIFIERS_ENV]: " " }, home)).toEqual({
    path: defaultPath,
    explicit: false,
  });
  expect(
    resolvePrivateIdentifiersLocation({ [PRIVATE_IDENTIFIERS_ENV]: "/lists/names.json" }, home),
  ).toEqual({ path: "/lists/names.json", explicit: true });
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
    const state = readPrivateIdentifiers(expected, true);
    expect(state).toEqual({ status: "ready", path: expected, names: ["fictitiouswidget"] });
  });
});

it("accepts a list path with spaces", () => {
  withTemporaryDirectory((directory) => {
    const repository = join(directory, "repository");
    mkdirSync(repository);
    const spacedDirectory = join(directory, "lists with spaces");
    mkdirSync(spacedDirectory);
    const listPath = writeList(spacedDirectory, '["fictitiouswidget"]');
    const location = resolvePrivateIdentifiersLocation(
      { [PRIVATE_IDENTIFIERS_ENV]: listPath },
      directory,
      repository,
    );
    expect(location).toEqual({ path: realpathSync(listPath), explicit: true });
    const state = readPrivateIdentifiers(location.path, location.explicit);
    expect(state).toEqual({ status: "ready", path: location.path, names: ["fictitiouswidget"] });
    if (state.status !== "ready") return;
    expect(
      findPrivateIdentifierTextFindings(
        "docs/notes.md",
        "first\nfictitiouswidget here\n",
        state.names,
      ),
    ).toEqual(["private identifier #1 in docs/notes.md:2"]);
  });
});

it("reads a list through a symbolic link", () => {
  withTemporaryDirectory((directory) => {
    const repository = join(directory, "repository");
    mkdirSync(repository);
    const listPath = writeList(directory, '["fictitiouswidget"]');
    const linkedPath = join(directory, "linked list.json");
    symlinkSync(listPath, linkedPath);
    const location = resolvePrivateIdentifiersLocation(
      { [PRIVATE_IDENTIFIERS_ENV]: linkedPath },
      directory,
      repository,
    );
    expect(location).toEqual({ path: realpathSync(listPath), explicit: true });
    expect(readPrivateIdentifiers(location.path, location.explicit)).toEqual({
      status: "ready",
      path: realpathSync(listPath),
      names: ["fictitiouswidget"],
    });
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
    const repository = join(directory, "fictitious-widget");
    mkdirSync(repository);
    const linkedPath = join(repository, "linked-outside.json");
    symlinkSync(writeList(directory, '["fictitious-widget"]'), linkedPath);
    const resolveLinked = (): string =>
      resolvePrivateIdentifiersPath(
        { [PRIVATE_IDENTIFIERS_ENV]: linkedPath },
        directory,
        repository,
      );
    const message = expectHiddenFailure(resolveLinked, "fictitious-widget");
    expect(message).toContain("outside the repository");
  });
});

it("skips a missing default file with one clear line", () => {
  withTemporaryDirectory((directory) => {
    const label = "fictitious-skip-label";
    const path = join(directory, label, "missing.json");
    const state = readPrivateIdentifiers(path);
    expect(state).toEqual({ status: "missing", path });
    const decision = decidePrivateIdentifiers(state, false);
    expect(decision).toMatchObject({ status: "skip", path });
    if (decision.status !== "skip") return;
    expect(decision.reason).not.toContain(label);
    expect(decision.reason).not.toContain(path);
    expect(decision.reason).toContain("not found");
    expect(decision.reason).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(decision.reason).toContain(REQUIRE_PRIVATE_IDENTIFIERS_ENV);
    expect(decision.reason).toContain("skipped");
    expect(decision.reason).not.toContain("\n");
  });
});

it("fails a missing file when the environment path is explicit", () => {
  withTemporaryDirectory((directory) => {
    const label = "fictitious-explicit-label";
    const path = join(directory, label, "missing list.json");
    const state = readPrivateIdentifiers(path, true);
    expect(state).toEqual({ status: "missing", path, explicit: true });
    const message = expectHiddenFailure(() => decidePrivateIdentifiers(state, false), label);
    expect(message).not.toContain(path);
    expect(message).toContain("not found");
    expect(message).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(message).not.toContain("fictitiouswidget");
  });
});

it("fails a missing file when the list is required", () => {
  withTemporaryDirectory((directory) => {
    const label = "fictitious-required-label";
    const path = join(directory, label, "missing.json");
    const state = readPrivateIdentifiers(path);
    const message = expectHiddenFailure(() => decidePrivateIdentifiers(state, true), label);
    expect(message).toContain("not found");
    expect(message).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(message).toContain(REQUIRE_PRIVATE_IDENTIFIERS_ENV);
  });
});

it("fails a list path that cannot be read", () => {
  withTemporaryDirectory((directory) => {
    const label = "fictitious-unreadable-label";
    const path = join(directory, `${label} list directory`);
    mkdirSync(path);
    const message = expectHiddenFailure(() => readPrivateIdentifiers(path, true), label);
    expect(message).toContain("cannot be read");
    expect(message).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(message).not.toContain("fictitiouswidget");
  });
});

it.each([
  ["invalid JSON", '["fictitiouswidget"', /invalid JSON/],
  ["a non-array JSON value", '{"name":"fictitiouswidget"}', /array/],
  ["a root object with extra fields", '{"names":["fictitiouswidget"],"extra":true}', /array/],
  ["a blank entry", '["fictitiouswidget",""]', /item 2/],
  ["a non-string entry", '["fictitiouswidget",42]', /item 2/],
  ["an object entry with extra fields", '[{"name":"fictitiouswidget","note":"extra"}]', /item 1/],
] as const)("rejects a broken file: %s", (_label, content, expected) => {
  withTemporaryDirectory((directory) => {
    const label = "fictitious-format-label";
    const path = writeList(directory, content, `${label}.json`);
    const parse = (): unknown => parsePrivateIdentifiers(path, readFileSync(path, "utf8"));
    expect(parse).toThrow(expected);
    const message = expectHiddenFailure(parse, label);
    expect(message).toMatch(expected);
    expect(message).toContain("invalid format");
    expect(message).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(message).not.toContain("fictitiouswidget");
    expect(message).not.toContain("extra");
    const readMessage = expectHiddenFailure(() => readPrivateIdentifiers(path), label);
    expect(readMessage).toMatch(expected);
  });
});

it("rejects an empty list and an empty file", () => {
  withTemporaryDirectory((directory) => {
    const listLabel = "fictitious-empty-list-label";
    const listPath = writeList(directory, "[]", `${listLabel}.json`);
    const listMessage = expectHiddenFailure(
      () => readPrivateIdentifiers(listPath, true),
      listLabel,
    );
    expect(listMessage).toContain("private identifier list is empty");
    expect(listMessage).toContain(PRIVATE_IDENTIFIERS_ENV);
    const fileLabel = "fictitious-empty-file-label";
    const emptyFile = join(directory, `${fileLabel}.json`);
    writeFileSync(emptyFile, " \n");
    const message = expectHiddenFailure(() => readPrivateIdentifiers(emptyFile, true), fileLabel);
    expect(message).toContain("private identifier list is empty");
    expect(message).toContain(PRIVATE_IDENTIFIERS_ENV);
    expect(message).not.toContain("fictitiouswidget");
  });
});

const sampleMatches = (directory: string): readonly string[] => {
  const listPath = writeList(directory, '["fictitiouswidget","sample_schema"]');
  const state = readPrivateIdentifiers(listPath, true);
  if (state.status !== "ready") throw new Error("expected a ready list");
  const content = [
    "clean line",
    "SQL PREFIX_SAMPLE_SCHEMA_FLOW.pkb",
    "fictitiouswidget.example",
    "still clean",
    "sample_schema again",
  ].join("\n");
  writeFileSync(join(directory, "notes.md"), content);
  return findPrivateIdentifierTextFindings("docs/notes.md", content, state.names);
};

it("reports the matching file, line and list position without the name", () => {
  withTemporaryDirectory((directory) => {
    const reported = sampleMatches(directory);
    expect(reported).toEqual([
      "private identifier #2 in docs/notes.md:2",
      "private identifier #1 in docs/notes.md:3",
      "private identifier #2 in docs/notes.md:5",
    ]);
    expect(
      reported.every((line) => /^private identifier #\d+ in docs\/notes\.md:\d+$/u.test(line)),
    ).toBe(true);
  });
});

it("prints nothing extra in matching output", () => {
  withTemporaryDirectory((directory) => {
    const reported = sampleMatches(directory);
    const output = reported.join("\n");
    expect(output).not.toContain("sample_schema");
    expect(output).not.toContain("fictitiouswidget");
    expect(output).not.toContain("SQL PREFIX");
    const failure = failureText(() => {
      expect(reported).toEqual([]);
    });
    expect(failure).not.toContain("sample_schema");
    expect(failure).not.toContain("fictitiouswidget");
  });
});

it("orders occurrences by line and deduplicates one position per line", () => {
  const occurrences = findPrivateIdentifierOccurrences(
    "clean\nsample_schema and sample_schema\nfictitiouswidget\nsample_schema\n",
    ["fictitiouswidget", "sample_schema"],
  );
  expect(occurrences).toEqual([
    { position: 2, line: 2 },
    { position: 1, line: 3 },
    { position: 2, line: 4 },
  ]);
  expect(formatPrivateIdentifierFinding("docs/notes.md", 1, 3)).toBe(
    "private identifier #1 in docs/notes.md:3",
  );
  expect(formatPrivateIdentifierFinding("docs/notes.md", 1)).toBe(
    "private identifier #1 in docs/notes.md",
  );
});

it("redacts a private identifier that occurs in a file or folder path", () => {
  withTemporaryDirectory((directory) => {
    const listPath = writeList(directory, '["fictitiouswidget","sample_schema"]');
    const state = readPrivateIdentifiers(listPath, true);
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
    const failure = failureText(() => {
      expect(reported).toEqual([]);
    });
    expect(failure).not.toBe("");
    expect(failure).not.toContain("fictitiouswidget");
    expect(failure).not.toContain("sample_schema");
  });
});

it("reports nothing for clean content", () => {
  withTemporaryDirectory((directory) => {
    const listPath = writeList(directory, '["fictitiouswidget"]');
    const state = readPrivateIdentifiers(listPath, true);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    const file = join(directory, "clean.md");
    writeFileSync(file, "Synthetic text without private names.\n");
    const content = readFileSync(file, "utf8");
    expect(findPrivateIdentifierPositions(content, state.names)).toEqual([]);
    expect(findPrivateIdentifierOccurrences(content, state.names)).toEqual([]);
    expect(findPrivateIdentifierTextFindings("docs/clean.md", content, state.names)).toEqual([]);
  });
});

it("matches and redacts a long segmented identifier without exhausting the stack", () => {
  const identifier = `${"a-".repeat(10_000)}a`;
  expect(findPrivateIdentifierPositions(identifier, [identifier])).toEqual([1]);
  expect(redactPrivateIdentifiers(identifier, [identifier])).toBe("<redacted>");
});

it("matches Unicode names in text and redacts them in paths", () => {
  const synthetic = "СИНТЕТИКА-001";
  const identifiers = [synthetic];
  expect(
    findPrivateIdentifierTextFindings("fixture.md", synthetic.toLowerCase(), identifiers),
  ).toEqual(["private identifier #1 in fixture.md:1"]);
  expect(findPrivateIdentifierPathFindings(`docs/${synthetic}.txt`, identifiers)).toEqual([
    "private identifier #1 in docs/<redacted>.txt",
  ]);
  expect(findPrivateIdentifierPositions(`PREFIX${synthetic}`, identifiers)).toEqual([]);
});

it("matches canonical equivalents and withholds paths whose offsets would change", () => {
  const identifier = "caf\u00E9";
  const path = "docs/cafe\u0301.md";
  expect(findPrivateIdentifierPositions(path, [identifier])).toEqual([1]);
  expect(findPrivateIdentifierPathFindings(path, [identifier])).toEqual([
    "private identifier #1 in <redacted>",
  ]);
});

it.each([
  ["acme", "acmeый", "<redacted>ый"],
  ["acme", "серверacme", "сервер<redacted>"],
  ["acme", "серверacme-corp", "сервер<redacted>-corp"],
  ["acme-corp", "на acmecorpе", "на <redacted>е"],
])("finds and redacts the Latin name %s glued to other letters in %s", (name, text, redacted) => {
  expect(findPrivateIdentifierPositions(text, [name])).toEqual([1]);
  expect(redactPrivateIdentifiers(text, [name])).toBe(redacted);
});

it("keeps Latin word boundaries and reports a name once", () => {
  expect(findPrivateIdentifierPositions("acmeologyый", ["acme"])).toEqual([]);
  expect(findPrivateIdentifierPositions("acme acmeый", ["acme"])).toEqual([1]);
  expect(redactPrivateIdentifiers("acme/acmeый", ["acme"])).toBe("<redacted>/<redacted>ый");
});

it.each(["acmeology", "preacme", "preacmeый", "серверacmeology", "acронимы"])(
  "leaves the ordinary word %s alone",
  (word) => {
    expect(findPrivateIdentifierPositions(word, ["acme"])).toEqual([]);
    expect(redactPrivateIdentifiers(word, ["acme"])).toBe(word);
  },
);
