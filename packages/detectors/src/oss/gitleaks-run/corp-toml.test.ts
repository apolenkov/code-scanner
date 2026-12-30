import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type * as codescanCore from "@codescan/core";
import { FINDING_RULE_IDS, INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS, GITLEAKS_RULE_KIND } from "./corp-toml.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";
import { nodeExec } from "./gitleaks-exec.js";

/** Decodes the emitted `regex = "..."` basic strings — JSON.parse is a
 * valid decoder here because the generator emits JSON.stringify output
 * (TOML basic strings and JSON strings share the escape set). */
const regexesOf = (toml: string): readonly string[] =>
  [...toml.matchAll(/^regex = (".*")$/gm)].map((match) => JSON.parse(match[1] ?? "") as string);

describe("buildGitleaksConfig", () => {
  const toml = buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS);

  it("extends the default gitleaks rules (credential-secret)", () => {
    expect(toml).toContain("[extend]");
    expect(toml).toContain("useDefault = true");
  });

  it("contains domain and marker rules", () => {
    expect(toml).toContain('id = "corp-internal-domain"');
    expect(toml).toContain('id = "corp-confidentiality-marker"');
  });

  it("contains no person-name rules — the kind belongs to the regex engine", () => {
    expect(toml).not.toContain("person-name");
    expect(toml).not.toMatch(/[Фф]амилия/);
  });

  it("escapes domain metacharacters in the regex", () => {
    expect(regexesOf(buildGitleaksConfig(["a.b+c"], []))).toContain(
      String.raw`(?im)(?:\b|^|[^\p{L}\p{M}\p{N}_])((?:[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*\.)*(?:a\.b\+c)(?::\d+)?)(?:\b|$|[^\p{L}\p{M}\p{N}_])`,
    );
  });
});

describe("buildGitleaksConfig value filtering", () => {
  it("empty lists → the rule is not emitted (`(?:)` would match everywhere)", () => {
    const out = buildGitleaksConfig([], []);
    expect(out).toContain("useDefault = true");
    expect(out).not.toContain("[[rules]]");
  });

  it("drops only empty/whitespace-only values — an empty alternative matches everywhere", () => {
    const out = buildGitleaksConfig(["ok.ru", "", " ".repeat(3)], ["valid marker", "  "]);
    const regexes = regexesOf(out);
    expect(regexes.some((re) => re.includes(String.raw`ok\.ru`))).toBe(true);
    expect(regexes.some((re) => re.includes(String.raw`valid\s+marker`))).toBe(true);
    // still exactly two [[rules]]
    expect(out.match(/\[\[rules\]\]/g)).toHaveLength(2);
  });
});

describe("buildGitleaksConfig string escaping", () => {
  it("keeps interior apostrophes — verbatim in basic strings", () => {
    const [marker] = regexesOf(buildGitleaksConfig([], ["don't leak", "l'interne"]));
    expect(marker).toContain(String.raw`don't\s+leak`);
    expect(marker).toContain("l'interne");
  });

  it("keeps any run of apostrophes incl. ''' — basic strings need no escape", () => {
    const regexes = regexesOf(buildGitleaksConfig(["evil'''x.ru"], ["cut'''marker", "o''clock"]));
    expect(regexes.some((re) => re.includes(String.raw`evil'''x\.ru`))).toBe(true);
    expect(regexes.some((re) => re.includes("cut'''marker"))).toBe(true);
    expect(regexes.some((re) => re.includes("o''clock"))).toBe(true);
  });

  it("escapes control characters as unicode escapes — legal TOML, no drops", () => {
    const out = buildGitleaksConfig([], ["bad\x07marker", "a\tb", "del\x7Fchar"]);
    const [marker] = regexesOf(out);
    expect(marker).toContain("bad\x07marker");
    expect(marker).toContain("a\tb");
    expect(marker).toContain("del\x7Fchar");
    // The emitted file must carry escapes — a raw BEL/DEL byte would
    // make the whole config unparseable.
    expect(out).not.toContain("\x07");
    expect(out).not.toContain("\x7F");
  });

  it("escapes quotes and backslashes inside the basic string", () => {
    const [marker] = regexesOf(buildGitleaksConfig([], ['say "hi"', String.raw`C:\path`]));
    expect(marker).toContain(String.raw`say\s+"hi"`);
    expect(marker).toContain(String.raw`C:\\path`);
  });
});

describe("buildGitleaksConfig rule ids", () => {
  it("GITLEAKS_RULE_KIND keys are the literal corp rule ids", () => {
    expect(Object.keys(GITLEAKS_RULE_KIND).sort()).toEqual([
      "corp-confidentiality-marker",
      "corp-internal-domain",
    ]);
    // The emitted ids and the kind map must stay in the core contract —
    // a drift in FINDING_RULE_IDS fails this test rather than silently
    // remapping findings.
    expect(Object.keys(GITLEAKS_RULE_KIND).sort()).toEqual([...FINDING_RULE_IDS].sort());
  });
});

const EXPECTED_DEFAULT_MARKERS: readonly string[] = [
  "коммерческая тайна",
  "коммерческая тайна и охраняемая законом",
  "конфиденциально",
  "строго конфиденциально",
  "для внутреннего использования",
  "для служебного пользования",
  "internal use only",
  "do not distribute",
  "proprietary and confidential",
  "trade secret",
  "trade secrets",
  "конфиденциальный характер",
  "конфиденциального характера",
  "конфиденциальному характеру",
  "конфиденциальным характером",
  "конфиденциальном характере",
  "конфиденциальная информация",
  "конфиденциальной информации",
  "конфиденциальную информацию",
  "конфиденциальной информацией",
];

describe("buildGitleaksConfig literal contracts", () => {
  it("emits the explicit default marker set — drift fails the test, not detection", () => {
    expect([...DEFAULT_MARKERS]).toEqual(EXPECTED_DEFAULT_MARKERS);
  });

  it("an empty config is exactly the default-rules header — no junk lines", () => {
    expect(buildGitleaksConfig([], [])).toBe("[extend]\nuseDefault = true\n");
  });

  it("each rule section carries its id and its own description", () => {
    const out = buildGitleaksConfig(["northwind.example"], ["trade secret"]);
    expect(out).toContain('id = "corp-internal-domain"');
    expect(out).toContain('description = "Corporate/internal domain reference"');
    expect(out).toContain('id = "corp-confidentiality-marker"');
    expect(out).toContain('description = "Confidentiality / trade-secret marker"');
  });
});

describe("buildGitleaksConfig emitted regexes", () => {
  it("the regexes are exactly the alternations of the safe values", () => {
    const [domain, marker] = regexesOf(buildGitleaksConfig(["  ", "ok.ru", ""], ["a  b"]));
    // Whitespace-only values never reach the alternation, and a run of
    // spaces collapses into a single \s+.
    expect(domain).toBe(
      String.raw`(?im)(?:\b|^|[^\p{L}\p{M}\p{N}_])((?:[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*\.)*(?:ok\.ru)(?::\d+)?)(?:\b|$|[^\p{L}\p{M}\p{N}_])`,
    );
    expect(marker).toBe(String.raw`(?im)(a\s+b)(?:$|[^\p{L}\p{M}])`);
  });
});

describe("buildGitleaksConfig rule order", () => {
  it("keeps each emitted rule attached to its kind if the core ID order changes", async () => {
    vi.resetModules();
    vi.doMock("@codescan/core", async (importOriginal) => ({
      ...(await importOriginal<typeof codescanCore>()),
      FINDING_RULE_IDS: ["corp-confidentiality-marker", "corp-internal-domain"],
    }));

    try {
      const { buildGitleaksConfig, GITLEAKS_RULE_KIND } = await import("./corp-toml.js");
      const blocks = buildGitleaksConfig(["northwind.example"], ["trade secret"])
        .split("[[rules]]\n")
        .slice(1);
      const rules = blocks.map((block) => ({
        id: /^id = "([^"]+)"/m.exec(block)?.[1],
        regex: regexesOf(block)[0],
      }));

      expect(rules).toHaveLength(2);
      expect(rules[0]?.id).toBe("corp-internal-domain");
      expect(rules[0]?.regex).toContain("northwind");
      expect(rules[1]?.id).toBe("corp-confidentiality-marker");
      expect(rules[1]?.regex).toContain(String.raw`trade\s+secret`);
      expect(GITLEAKS_RULE_KIND["corp-internal-domain"]).toBe("internal-domain");
      expect(GITLEAKS_RULE_KIND["corp-confidentiality-marker"]).toBe("confidentiality-marker");
    } finally {
      vi.doUnmock("@codescan/core");
      vi.resetModules();
    }
  });
});

// The generated TOML must load under the real installed
// binary — a malformed config aborts the whole scan, so this is
// verified, not assumed. The binary is required.
const gitleaksBin = resolveGitleaksBinary();

it("gitleaks binary is installed", () => {
  expect(gitleaksBin).toBeDefined();
});

const probeArgs = (dir: string): readonly string[] => [
  "dir",
  join(dir, "scan"),
  "--config",
  join(dir, "corp.toml"),
  "--report-format",
  "json",
  "--report-path",
  join(dir, "report.json"),
  "--exit-code",
  "0",
  "--redact=0",
];

const probe = async (
  domains: readonly string[],
  markers: readonly string[],
  text: string,
): Promise<
  readonly {
    RuleID?: string;
    Match?: string;
    Secret?: string;
    StartLine?: number;
    EndLine?: number;
    StartColumn?: number;
    EndColumn?: number;
  }[]
> => {
  const dir = mkdtempSync(join(tmpdir(), "corp-toml-it-"));
  writeFileSync(join(dir, "corp.toml"), buildGitleaksConfig(domains, markers));
  mkdirSync(join(dir, "scan"));
  writeFileSync(join(dir, "scan", "f.txt"), text);
  // nodeExec throws on a non-zero exit — a malformed config is a fatal
  // exit, so this call is itself the parse assertion.
  await nodeExec(gitleaksBin?.path ?? "gitleaks", probeArgs(dir), {
    cwd: dir,
    timeout: 60_000,
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as readonly {
    RuleID?: string;
    Match?: string;
  }[];
};

describe("buildGitleaksConfig — real gitleaks binary: default config and apostrophes", () => {
  it("default config parses and matches under the installed binary", async () => {
    const report = await probe(
      INTERNAL_DOMAIN_SEED,
      DEFAULT_MARKERS,
      "ref api.northwind.example\nкоммерческая тайна\n",
    );
    const ruleIds = report.map((entry) => entry.RuleID);
    expect(ruleIds).toContain("corp-internal-domain");
    expect(ruleIds).toContain("corp-confidentiality-marker");
  }, 90_000);

  it("a config with apostrophe markers parses — and the marker matches", async () => {
    const report = await probe(
      ["a'host.ru"],
      ["don't leak", "l'interne", "o''clock"],
      "don't leak this\n",
    );
    expect(report.some((entry) => entry.RuleID === "corp-confidentiality-marker")).toBe(true);
  }, 90_000);
});

describe("buildGitleaksConfig — real gitleaks binary: quotes and control characters", () => {
  it("a '''-bearing domain and marker parse — and both match", async () => {
    const report = await probe(
      ["evil'''x.ru"],
      ["cut'''marker", "o''clock"],
      "cut'''marker now\nref evil'''x.ru\n",
    );
    const ruleIds = report.map((entry) => entry.RuleID);
    expect(ruleIds).toContain("corp-internal-domain");
    expect(ruleIds).toContain("corp-confidentiality-marker");
  }, 90_000);

  it("control characters in markers parse — unicode escapes match", async () => {
    const report = await probe([], ["bad\x07marker", "a\tb"], "bad\x07marker!\na\tb tab\n");
    const matches = report
      .filter((entry) => entry.RuleID === "corp-confidentiality-marker")
      .map((entry) => entry.Secret);
    expect(matches).toContain("bad\x07marker");
    expect(matches).toContain("a\tb");
  }, 90_000);
});

describe("domain boundaries in the installed gitleaks binary", () => {
  it("recognizes a Unicode host and port without matching parts of longer names", async () => {
    const report = await probe(
      ["Корп.РФ", "sample.example"],
      [],
      "https://портал.корп.рф/login\nкорп.рф:443\nнекорп.рф\nкорп.рфс\ndb.sample.example:5432\n",
    );
    expect(report.filter((entry) => entry.RuleID === "corp-internal-domain")).toHaveLength(3);
  });
});

it.each([
  ["corp.example", "corp.example"],
  ['"corp.example"', "corp.example"],
  [`HOST="\${GITLAB_HOST:-gitlab.corp.example}"`, "gitlab.corp.example"],
  ["--corp.example--", "corp.example"],
  ["my-corp.example", "corp.example"],
  ["corp.example-backup", "corp.example"],
  [":corp.example", "corp.example"],
  ["/corp.example/", "corp.example"],
  ["@corp.example", "corp.example"],
  ["_corp.example", undefined],
  ["corp.example_", undefined],
  ["(corp.example)", "corp.example"],
  ["db.corp.example:443", "db.corp.example:443"],
  ["портал.корп.рф", "портал.корп.рф"],
  ["скорп.рф", undefined],
  ["корп.рфя", undefined],
  ["notcorp.example", undefined],
  ["corp.examples", undefined],
  // A Latin host glued to another script still counts: a spare finding is safer than a missed one.
  ["corp.exampleя", "corp.example"],
  ["яcorp.example", "corp.example"],
  ["корп.рф1", "корп.рф"],
  ["aкорп.рф", "корп.рф"],
])("captures the configured host in %s", async (input, expected) => {
  const report = await probe(["corp.example", "Корп.РФ"], [], input);
  expect(
    report.filter((entry) => entry.RuleID === "corp-internal-domain").map((entry) => entry.Secret),
  ).toEqual(expected === undefined ? [] : [expected]);
});

it("captures every whole host in a list on one line", async () => {
  const report = await probe(
    ["corp.example", "team.example", "корп.рф"],
    [],
    "db.corp.example,api.corp.example team.example,corp.example корп.рф,team.example",
  );
  expect(
    report.filter((entry) => entry.RuleID === "corp-internal-domain").map((entry) => entry.Secret),
  ).toEqual([
    "db.corp.example",
    "api.corp.example",
    "team.example",
    "corp.example",
    "корп.рф",
    "team.example",
  ]);
});

it("matches marker endings in every default phrase", () => {
  const pattern = new RegExp(
    (regexesOf(buildGitleaksConfig([], DEFAULT_MARKERS))[0] ?? "").replace(/^\(\?im?\)/, ""),
    "imu",
  );
  DEFAULT_MARKERS.forEach((marker) => {
    expect(pattern.test(`«${marker.toUpperCase().replaceAll(" ", "  ")}»`)).toBe(true);
  });
  expect(pattern.test("Политика конфиденциальности")).toBe(false);
  expect(pattern.test("неконфиденциально")).toBe(true);
});

it("excludes the confidentiality noun in the installed scanner", async () => {
  const matches = await probe(
    [],
    DEFAULT_MARKERS,
    "Политика конфиденциальности\n«КОНФИДЕНЦИАЛЬНО»\nСтрого  конфиденциально!\n",
  );
  expect(
    matches
      .filter((entry) => entry.RuleID === "corp-confidentiality-marker")
      .map((entry) => entry.Secret),
  ).toEqual(["КОНФИДЕНЦИАЛЬНО", "Строго  конфиденциально"]);
}, 90_000);

const decoratedLines = (mark: string): readonly string[] => [
  `_${mark}_`,
  `__${mark}__`,
  `${mark}_2026`,
  `договор_${mark}.docx`,
  String.raw`\n${mark}\n`,
  String.raw`\t${mark}`,
  `1${mark}`,
  "Contains trade secrets of ACME",
  "TRADE SECRETS",
  `${mark} Для служебного пользования`,
  `${mark}|Коммерческая тайна`,
  "Конфиденциального характера",
  "Конфиденциальной информации",
  "конфиденциальность конфиденциальности конфиденциальностью",
];

it("keeps decorated and adjacent marks in the installed scanner", async () => {
  const mark = "Конфиденциально";
  const lines = decoratedLines(mark);
  const hits = await probe([], DEFAULT_MARKERS, lines.join("\n"));
  expect(
    hits.filter((hit) => hit.RuleID === "corp-confidentiality-marker").map((hit) => hit.Secret),
  ).toEqual([
    ...Array<string>(7).fill(mark),
    "trade secrets",
    "TRADE SECRETS",
    mark,
    "Для служебного пользования",
    mark,
    "Коммерческая тайна",
    "Конфиденциального характера",
    "Конфиденциальной информации",
  ]);
}, 90_000);

it("captures the real coordinates of an adjacent multiline run", async () => {
  const hits = await probe([], ["alpha", "!beta"], "xx alpha\n!beta!beta\n");
  expect(hits.filter((hit) => hit.RuleID === "corp-confidentiality-marker")).toEqual([
    expect.objectContaining({
      Secret: "alpha\n!beta!beta",
      StartLine: 1,
      EndLine: 2,
      StartColumn: 4,
      EndColumn: 11,
    }),
  ]);
}, 90_000);

const RUSSIAN_CASE_LINES: readonly string[] = [
  "Конфиденциальный характер",
  "конфиденциального характера",
  "конфиденциальному характеру",
  "конфиденциальным характером",
  "о конфиденциальном характере",
  "Конфиденциальная информация",
  "конфиденциальной информации",
  "конфиденциальную  информацию",
  "конфиденциальной информацией",
];

const RUSSIAN_CASE_NON_MATCHES: readonly string[] = [
  "Политика конфиденциальности",
  "конфиденциальность и конфиденциальностью",
  "конфиденциальная информационная система",
  "конфиденциальный характерный пример",
];

const RUSSIAN_CASE_EXPECTED: readonly string[] = [
  "Конфиденциальный характер",
  "конфиденциального характера",
  "конфиденциальному характеру",
  "конфиденциальным характером",
  "конфиденциальном характере",
  "Конфиденциальная информация",
  "конфиденциальной информации",
  "конфиденциальную  информацию",
  "конфиденциальной информацией",
];

it("matches every Russian grammatical case of the two confidentiality phrases without noun leaks", async () => {
  const hits = await probe(
    [],
    DEFAULT_MARKERS,
    [...RUSSIAN_CASE_LINES, ...RUSSIAN_CASE_NON_MATCHES].join("\n"),
  );
  expect(
    hits.filter((hit) => hit.RuleID === "corp-confidentiality-marker").map((hit) => hit.Secret),
  ).toEqual(RUSSIAN_CASE_EXPECTED);
}, 90_000);
