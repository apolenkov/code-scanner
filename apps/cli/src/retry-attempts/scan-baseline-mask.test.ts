import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import {
  cleanupFixtures,
  findingsOf,
  makeRepo,
  OTHER_KEY,
  REAL_SCAN_TIMEOUT_MS,
  scan,
  TWO,
} from "../test-utils/async-fixture/scan-baseline.fixture.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).historyMock(
    importOriginal,
  ),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).detectorsMock(
    importOriginal,
  ),
);
vi.mock("../preflight/preflight.js", async () =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).preflightMock(),
);
vi.mock("../viewer-template.js", async () =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).viewerTemplateMock(),
);

afterEach(cleanupFixtures);

describe("scan --baseline: excerpt mask width", () => {
  const NOTE = "--mask-edge";

  it(
    "keys follow the width: the same width suppresses, another one does not",
    async () => {
      await splitStep0007(NOTE);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "--write-baseline under --reveal keys at the run width, not at the default",
    async () => {
      const fixture = await makeRepo(TWO);
      await splitStep0001(fixture);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "a value up to 8 characters keeps its key at every width, a longer one does not",
    async () => {
      await splitStep0012();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0011();
});

describe("scan --mask-edge: report artifacts", () => {
  const VALUE = "al_alpha_value_01";
  const ONE = { "a.txt": `secret:${VALUE}\n` } as const;

  const artifacts = async (outDir: string): Promise<Record<string, string>> =>
    Object.fromEntries(
      await Promise.all(
        [
          "findings.json",
          "summary.json",
          "remediation-plan.md",
          "fix-request.md",
          "findings.sarif",
          "index.html",
        ].map(async (name) => [name, await readFile(join(outDir, name), "utf8")] as const),
      ),
    );

  it(
    "writes '… [N]' and no character of the value anywhere at width 0",
    async () => {
      await splitStep0006(ONE, artifacts, VALUE);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0010(ONE, artifacts, VALUE);
});

async function splitStep0001(
  fixture: import("../test-utils/async-fixture/scan-baseline.fixture.js").Fixture,
): Promise<void> {
  await forEachSequential([0, 1] as const, async (maskEdge) => {
    const base = join(fixture.root, `reveal-${String(maskEdge)}.json`);
    const written = await scan(fixture, {
      writeBaselinePath: base,
      reveal: true,
      maskEdge,
    });
    expect(written.code).toBe(1);

    // A normal run of the same width finds exactly those keys.
    const plain = await scan(fixture, { baselinePath: base, maskEdge });
    expect(plain.code).toBe(0);
    expect(plain.out).toContain("2 findings suppressed by baseline");
    expect(plain.err).not.toContain("baseline keys matched");
    // The default width does not.
    const other = await scan(fixture, { baselinePath: base });
    expect(other.code).toBe(1);
    expect(other.err).toContain("warning: 0 of 2 baseline keys matched");
  });
}

async function splitStep0002(
  artifacts: (outDir: string) => Promise<Record<string, string>>,
  explicit: {
    readonly code: number;
    readonly out: string;
    readonly err: string;
    readonly outDir: string;
  },
  a: Record<string, string>,
): Promise<void> {
  const b = await artifacts(explicit.outDir);
  ["findings.json", "remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
    {
      expect(b[name], name).toBe(a[name]);
    }
  });
  const clock = new Set(["generatedAt", "durationMs", "timings"]);
  const summaryOf = (text: string | undefined): unknown =>
    Object.fromEntries(
      Object.entries(JSON.parse(text ?? "{}") as Record<string, unknown>).filter(
        ([key]) => !clock.has(key),
      ),
    );
  expect(summaryOf(b["summary.json"])).toEqual(summaryOf(a["summary.json"]));
}

async function splitStep0003(
  fixture: import("../test-utils/async-fixture/scan-baseline.fixture.js").Fixture,
): Promise<void> {
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base, maskEdge: 0 });
  await fixture.put("a.txt", "secret:zz_omega_value_99\n");
  const sameLength = await scan(fixture, {
    baselinePath: base,
    maskEdge: 0,
  });
  expect(sameLength.code).toBe(0);
  const base2 = join(fixture.root, "base2.json");
  await fixture.put("a.txt", "secret:al_alpha_value_01\n");
  await scan(fixture, { writeBaselinePath: base2 });
  await fixture.put("a.txt", "secret:zz_omega_value_99\n");
  expect((await scan(fixture, { baselinePath: base2 })).code).toBe(1);
  await fixture.put("a.txt", "secret:al_alpha_value_0123456\n");
  const longer = await scan(fixture, { baselinePath: base, maskEdge: 0 });
  expect(longer.code).toBe(1);
}

interface SplitStep0004Context {
  readonly artifacts: (outDir: string) => Promise<Record<string, string>>;
  readonly revealed: {
    readonly code: number;
    readonly out: string;
    readonly err: string;
    readonly outDir: string;
  };
  readonly VALUE: "al_alpha_value_01";
  readonly fixture: import("../test-utils/async-fixture/scan-baseline.fixture.js").Fixture;
}
async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { artifacts, revealed, VALUE, fixture } = splitContext;
  const docs = await artifacts(revealed.outDir);
  expect((await findingsOf(revealed.outDir))[0]?.excerpt).toBe(VALUE);
  ["remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
    {
      expect(docs[name], name).not.toContain(VALUE);
      expect(docs[name], name).not.toContain("al_");
      expect(docs[name], name).toContain("… [17]");
    }
  });
  const wide = await scan(fixture, { reveal: true });
  const wideDocs = await artifacts(wide.outDir);
  ["remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
    {
      expect(wideDocs[name], name).toContain("al…01 [17]");
    }
  });
}

interface SplitStep0005Context {
  readonly revealed: {
    readonly code: number;
    readonly out: string;
    readonly err: string;
    readonly outDir: string;
  };
  readonly fixture: import("../test-utils/async-fixture/scan-baseline.fixture.js").Fixture;
  readonly NOTE: "--mask-edge";
  readonly base: string;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { revealed, fixture, NOTE, base } = splitContext;
  expect(revealed.code).toBe(0);
  expect(revealed.out).toContain("2 findings suppressed by baseline");
  const base2 = join(fixture.root, "base2.json");
  await scan(fixture, { writeBaselinePath: base2 });
  const mismatch = await scan(fixture, {
    baselinePath: base2,
    maskEdge: 0,
  });
  expect(mismatch.code).toBe(1);
  expect(mismatch.err).toContain("warning: 0 of 2 baseline keys matched");
  expect(mismatch.err).toContain(`${NOTE} 0`);
  const back = await scan(fixture, { baselinePath: base });
  expect(back.code).toBe(1);
  expect(back.err).toContain("warning: 0 of 2 baseline keys matched");
  expect(back.err).not.toContain(NOTE);
}

async function splitStep0006(
  ONE: { readonly "a.txt": "secret:al_alpha_value_01\n" },
  artifacts: (outDir: string) => Promise<Record<string, string>>,
  VALUE: "al_alpha_value_01",
): Promise<void> {
  const fixture = await makeRepo(ONE);
  const result = await scan(fixture, { maskEdge: 0 });
  expect(result.code).toBe(1);
  const docs = await artifacts(result.outDir);
  expect((await findingsOf(result.outDir))[0]?.excerpt).toBe("… [17]");
  Object.entries(docs).forEach(([name, text]) => {
    {
      expect(text, name).not.toContain(VALUE);
      expect(text, name).not.toContain("al_");
      expect(text, name).not.toContain("al…");
    }
  });
  expect(docs["remediation-plan.md"]).toContain("… [17]");
}

async function splitStep0007(NOTE: "--mask-edge"): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base0.json");
  expect((await scan(fixture, { writeBaselinePath: base, maskEdge: 0 })).code).toBe(1);
  const same = await scan(fixture, { baselinePath: base, maskEdge: 0 });
  expect(same.code).toBe(0);
  expect(same.out).toContain("2 findings suppressed by baseline");
  expect(same.err).not.toContain("baseline keys matched");
  const revealed = await scan(fixture, {
    baselinePath: base,
    maskEdge: 0,
    reveal: true,
  });
  await splitStep0005({ revealed, fixture, NOTE, base });
}

function splitStep0008(
  ONE: { readonly "a.txt": "secret:al_alpha_value_01\n" },
  artifacts: (outDir: string) => Promise<Record<string, string>>,
  VALUE: "al_alpha_value_01",
): void {
  it(
    "re-masks the raw --reveal value at the width in the plan, the fix request and SARIF",
    async () => {
      const fixture = await makeRepo(ONE);
      const revealed = await scan(fixture, { reveal: true, maskEdge: 0 });
      await splitStep0004({ artifacts, revealed, VALUE, fixture });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

async function splitStep0009(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const wrong = await scan(fixture, {
    baselinePath: base,
    key: OTHER_KEY,
    maskEdge: 2,
  });
  const lines = wrong.err.split("\n").filter((line) => /^(warning|note):/.test(line));
  expect(lines).toEqual([
    "warning: 0 of 2 baseline keys matched; was the baseline built with another CODESCAN_BASELINE_KEY?",
  ]);
}

function splitStep0010(
  ONE: { readonly "a.txt": "secret:al_alpha_value_01\n" },
  artifacts: (outDir: string) => Promise<Record<string, string>>,
  VALUE: "al_alpha_value_01",
): void {
  it(
    "keeps the default report and keeps width 1 between the two",
    async () => {
      const fixture = await makeRepo(ONE);
      const byDefault = await scan(fixture);
      expect((await findingsOf(byDefault.outDir))[0]?.excerpt).toBe("al…01 [17]");
      const explicit = await scan(fixture, { maskEdge: 2 });
      const one = await scan(fixture, { maskEdge: 1 });
      expect((await findingsOf(one.outDir))[0]?.excerpt).toBe("a…1 [17]");
      // An explicit default is the default: every artifact is identical
      // apart from the run's own clock readings.
      const a = await artifacts(byDefault.outDir);
      await splitStep0002(artifacts, explicit, a);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0008(ONE, artifacts, VALUE);
}

function splitStep0011(): void {
  it(
    "keeps the default-width warning byte for byte",
    async () => {
      await splitStep0009();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  it(
    "at width 0 a value of another length is a new finding, one of equal length is not",
    async () => {
      const fixture = await makeRepo({ "a.txt": "secret:al_alpha_value_01\n" });
      await splitStep0003(fixture);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

async function splitStep0012(): Promise<void> {
  const fixture = await makeRepo({
    "a.txt": "secret:abc12\n",
    "b.txt": "secret:al_alpha_value_01\n",
  });
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const narrow = await scan(fixture, { baselinePath: base, maskEdge: 0 });
  expect(narrow.code).toBe(1);
  expect(narrow.out).toContain("1 finding suppressed by baseline");
  expect(narrow.err).not.toContain("baseline keys matched");
}
