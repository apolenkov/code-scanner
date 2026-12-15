import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FINDING_RULE_IDS, INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { nodeExec } from "../gitleaks-exec/gitleaks-exec.js";
import { buildGitleaksConfig, DEFAULT_MARKERS, GITLEAKS_RULE_KIND } from "./corp-toml.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";

/** Decodes the emitted `regex = "..."` basic strings — JSON.parse is a
 * valid decoder here because the generator emits JSON.stringify output
 * (TOML basic strings and JSON strings share the escape set). */
const regexesOf = (toml: string): readonly string[] =>
  [...toml.matchAll(/^regex = (".*")$/gm)].map((match) => JSON.parse(match[1] ?? "") as string);

const DEFAULT_TOML = buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS);

const buildgitleaksconfig_t1 = (): void => {
  it("extends the default gitleaks rules (credential-secret)", () => {
    expect(DEFAULT_TOML).toContain("[extend]");
    expect(DEFAULT_TOML).toContain("useDefault = true");
  });
};

const buildgitleaksconfig_t2 = (): void => {
  it("contains domain and marker rules", () => {
    expect(DEFAULT_TOML).toContain('id = "corp-internal-domain"');
    expect(DEFAULT_TOML).toContain('id = "corp-confidentiality-marker"');
  });
};

const buildgitleaksconfig_t3 = (): void => {
  it("contains no person-name rules — the kind belongs to the regex engine", () => {
    expect(DEFAULT_TOML).not.toContain("person-name");
    expect(DEFAULT_TOML).not.toMatch(/[Фф]амилия/);
  });
};

const buildgitleaksconfig_t4 = (): void => {
  it("escapes domain metacharacters in the regex", () => {
    expect(regexesOf(buildGitleaksConfig(["a.b+c"], []))).toContain(
      String.raw`(?i)\b(?:[a-z0-9-]+\.)*(?:a\.b\+c)(?::\d+)?\b`,
    );
  });
};

const buildgitleaksconfig_t5 = (): void => {
  it("empty lists → the rule is not emitted (`(?:)` would match everywhere)", () => {
    const out = buildGitleaksConfig([], []);
    expect(out).toContain("useDefault = true");
    expect(out).not.toContain("[[rules]]");
  });
};

const buildgitleaksconfig_t6 = (): void => {
  it("keeps interior apostrophes — verbatim in basic strings", () => {
    const [marker] = regexesOf(buildGitleaksConfig([], ["don't leak", "l'interne"]));
    expect(marker).toContain(String.raw`don't\s+leak`);
    expect(marker).toContain("l'interne");
  });
};

const buildgitleaksconfig_t7 = (): void => {
  it("drops only empty/whitespace-only values — an empty alternative matches everywhere", () => {
    const out = buildGitleaksConfig(["ok.ru", "", " ".repeat(3)], ["valid marker", "  "]);
    const regexes = regexesOf(out);
    expect(regexes.some((re) => re.includes(String.raw`ok\.ru`))).toBe(true);
    expect(regexes.some((re) => re.includes(String.raw`valid\s+marker`))).toBe(true);
    // still exactly two [[rules]]
    expect(out.match(/\[\[rules\]\]/g)).toHaveLength(2);
  });
};

const buildgitleaksconfig_t8 = (): void => {
  it("keeps any run of apostrophes incl. ''' — basic strings need no escape", () => {
    const regexes = regexesOf(buildGitleaksConfig(["evil'''x.ru"], ["cut'''marker", "o''clock"]));
    expect(regexes.some((re) => re.includes(String.raw`evil'''x\.ru`))).toBe(true);
    expect(regexes.some((re) => re.includes("cut'''marker"))).toBe(true);
    expect(regexes.some((re) => re.includes("o''clock"))).toBe(true);
  });
};

const buildgitleaksconfig_t9 = (): void => {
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
};

const buildgitleaksconfig_t10 = (): void => {
  it("escapes quotes and backslashes inside the basic string", () => {
    const [marker] = regexesOf(buildGitleaksConfig([], ['say "hi"', String.raw`C:\path`]));
    expect(marker).toContain(String.raw`say\s+"hi"`);
    expect(marker).toContain(String.raw`C:\\path`);
  });
};

const buildgitleaksconfig_t11 = (): void => {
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
};

const buildgitleaksconfig_t12 = (): void => {
  it("keeps each emitted rule attached to its kind if the core ID order changes", async () => {
    vi.resetModules();
    vi.doMock("@codescan/core", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@codescan/core")>()),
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
};

describe("buildGitleaksConfig", () => {
  buildgitleaksconfig_t1();
  buildgitleaksconfig_t2();
  buildgitleaksconfig_t3();
  buildgitleaksconfig_t4();
  buildgitleaksconfig_t5();
  buildgitleaksconfig_t6();
  buildgitleaksconfig_t7();
  buildgitleaksconfig_t8();
  buildgitleaksconfig_t9();
  buildgitleaksconfig_t10();
  buildgitleaksconfig_t11();
  buildgitleaksconfig_t12();
});

// The generated TOML must load under the real installed
// binary — a malformed config aborts the whole scan, so this is
// verified, not assumed. Skipped where no binary resolves.
const gitleaksBin = resolveGitleaksBinary();

// CI sets CODESCAN_REQUIRE_GITLEAKS=1 so a missing binary fails the run
// instead of silently skipping the real-binary suite below.
it.runIf(process.env.CODESCAN_REQUIRE_GITLEAKS === "1")(
  "gitleaks binary is installed when required",
  () => {
    expect(gitleaksBin).toBeDefined();
  },
);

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
): Promise<readonly { RuleID?: string; Match?: string }[]> => {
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

const binaryTest1 = (): void => {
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
};

const binaryTest2 = (): void => {
  it("a config with apostrophe markers parses — and the marker matches", async () => {
    const report = await probe(
      ["a'host.ru"],
      ["don't leak", "l'interne", "o''clock"],
      "don't leak this\n",
    );
    expect(report.some((entry) => entry.RuleID === "corp-confidentiality-marker")).toBe(true);
  }, 90_000);
};

const binaryTest3 = (): void => {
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
};

const binaryTest4 = (): void => {
  it("control characters in markers parse — unicode escapes match", async () => {
    const report = await probe([], ["bad\x07marker", "a\tb"], "bad\x07marker!\na\tb tab\n");
    const matches = report
      .filter((entry) => entry.RuleID === "corp-confidentiality-marker")
      .map((entry) => entry.Match);
    expect(matches).toContain("bad\x07marker");
    expect(matches).toContain("a\tb");
  }, 90_000);
};

describe.runIf(gitleaksBin !== undefined)("buildGitleaksConfig — real gitleaks binary", () => {
  binaryTest1();
  binaryTest2();
  binaryTest3();
  binaryTest4();
});
