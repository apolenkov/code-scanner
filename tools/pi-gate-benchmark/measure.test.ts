import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import type { GateScoring } from "./gate-score.js";
import { type Options, parseArgs } from "./measure-options.js";
import type { PreparedCorpus } from "./prepare-corpus.js";
import type { GateService } from "./product-scan.js";

// The harness talks to a paid Pi, a gate service, Git and the built CLI:
// every one of those boundaries is replaced here, the rest runs for real.
interface ScanRequestLike {
  readonly cliPath: string;
  readonly repoDir: string;
  readonly baseDir: string;
  readonly gatedDir: string;
  readonly baseHistory: string;
  readonly gateHistory: string;
  readonly gateUrl: string;
  readonly threshold: number;
  readonly gateModel: string;
}

const boundary = vi.hoisted(() => ({
  cliExists: true,
  readGateService:
    vi.fn<(url: string, model: string) => Promise<GateService>>(),
  gitOut: vi.fn<(args: readonly string[], cwd: string) => Promise<string>>(),
  runPairedScans:
    vi.fn<
      (input: ScanRequestLike) => Promise<{ baseDir: string; gatedDir: string }>
    >(),
  prepareCorpus:
    vi.fn<
      (
        options: Options,
        iterDir: string,
        label: string,
      ) => Promise<PreparedCorpus>
    >(),
  scoreCorpus:
    vi.fn<
      (
        url: string,
        model: string,
        repoDir: string,
        paths: readonly string[],
        concurrency: number,
        onProgress: (done: number, total: number) => void,
      ) => Promise<GateScoring>
    >(),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    access: (): Promise<void> =>
      boundary.cliExists
        ? Promise.resolve()
        : Promise.reject(new Error("ENOENT")),
  };
});
vi.mock("./product-scan.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./product-scan.js")>()),
  readGateService: boundary.readGateService,
  gitOut: boundary.gitOut,
  runPairedScans: boundary.runPairedScans,
}));
vi.mock("./prepare-corpus.js", () => ({
  prepareCorpus: boundary.prepareCorpus,
}));
vi.mock("./gate-score.js", () => ({ scoreCorpus: boundary.scoreCorpus }));

const { main } = await import("./measure.js");

let base = "";
let evidencePath = "";
let stdout: MockInstance<typeof process.stdout.write>;
let stderr: MockInstance<typeof process.stderr.write>;

const written = (spy: MockInstance<typeof process.stdout.write>): string =>
  spy.mock.calls.map((call) => String(call[0])).join("");

const writeJson = (path: string, body: unknown): Promise<void> =>
  writeFile(path, JSON.stringify(body), "utf8");

const summaryOf = (coverage: Record<string, number>) => ({
  usage: { piCalls: 5, piAttempts: 6, piTokens: { input: 100, output: 10 } },
  piCoverage: coverage,
  piProvenance: {
    modelId: "pi-model",
    modelRevision: "r1",
    detectorVersion: "pi@1",
  },
});

/** Reference scan finds f1 (s.ts) and f2 (c.ts); the gate skips c.ts. */
const arrangeScans = (gatedKeepsAll: boolean): void => {
  boundary.runPairedScans.mockImplementation(async (input) => {
    await mkdir(input.baseDir, { recursive: true });
    await mkdir(input.gatedDir, { recursive: true });
    await writeJson(
      join(input.baseDir, "summary.json"),
      summaryOf({ eligible: 10, selected: 10, checked: 10, notSelected: 0 }),
    );
    await writeJson(join(input.baseDir, "findings.json"), {
      findings: [
        { id: "f1", detectors: ["pi"], paths: ["s.ts"] },
        { id: "f2", detectors: ["pi"], paths: ["c.ts"] },
      ],
      files: [],
    });
    await writeJson(
      join(input.gatedDir, "summary.json"),
      summaryOf(
        gatedKeepsAll
          ? { eligible: 10, selected: 7, checked: 7, notSelected: 3 }
          : { eligible: 10, selected: 6, checked: 6, notSelected: 4 },
      ),
    );
    await writeJson(join(input.gatedDir, "findings.json"), {
      findings: gatedKeepsAll
        ? [
            { id: "f1", detectors: ["pi"], paths: ["s.ts"] },
            { id: "f2", detectors: ["pi"], paths: ["c.ts"] },
          ]
        : [{ id: "f1", detectors: ["pi"], paths: ["s.ts"] }],
      files: gatedKeepsAll
        ? [{ path: "other.ts", piStatus: "not-selected" }]
        : [{ path: "c.ts", piStatus: "not-selected" }],
    });
    return { baseDir: input.baseDir, gatedDir: input.gatedDir };
  });
};

const scoring = (unscored: readonly string[] = []): GateScoring => ({
  scores: new Map([
    ["s.ts", 0.9],
    ["c.ts", 0.1],
  ]),
  calls: 2,
  inputTokens: 20,
  outputTokens: 4,
  errors: unscored.length,
  unscored,
});

const argvFor = (extra: readonly string[] = []): string[] => [
  "--work-dir",
  join(base, "work"),
  "--evidence",
  evidencePath,
  "--no-oss",
  ...extra,
];

const options = (extra: readonly string[] = []): Options =>
  parseArgs(argvFor(extra), "/repo");

const prepared = (iterDir: string): PreparedCorpus => ({
  corpus: {
    repoDir: join(iterDir, "corpus", "repo"),
    labelsPath: join(iterDir, "corpus", "labels.jsonl"),
    commitSha: "c0ffee",
    seed: 1,
    labels: [
      {
        path: "s.ts",
        bucket: "sensitive",
        category: "credentials",
        language: "ts",
        sha256: "x",
      },
      {
        path: "c.ts",
        bucket: "clean",
        category: null,
        language: "ts",
        sha256: "x",
      },
    ],
  },
  labels: [
    {
      path: "s.ts",
      bucket: "sensitive",
      category: "credentials",
      language: "ts",
    },
    { path: "c.ts", bucket: "clean", category: null, language: "ts" },
  ],
  ossIncluded: false,
  ossReason: "disabled by flag",
  tracked: ["c.ts", "s.ts"],
});

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "measure-"));
  evidencePath = join(base, "evidence.md");
  boundary.cliExists = true;
  vi.stubEnv("BENCH_PI_PROVIDER_ID", "test-provider");
  vi.stubEnv("BENCH_PI_API_KEY_ENV", "TEST_PI_API_KEY");
  vi.stubEnv("BENCH_PI_MODEL_ID", "test/model-1");
  vi.stubEnv("TEST_PI_API_KEY", "synthetic-key");
  boundary.readGateService.mockResolvedValue({
    name: "gate-alias",
    run: "jaredpalmer/kev-4b",
    base: "base-model",
    releaseDate: "2026-10-07",
    backend: "backend",
    dtype: "bf16",
    temperature: 0,
  });
  boundary.gitOut.mockResolvedValue("deadbeef");
  boundary.prepareCorpus.mockImplementation((_options, iterDir) =>
    Promise.resolve(prepared(iterDir)),
  );
  boundary.scoreCorpus.mockImplementation((_u, _m, _r, _p, _c, onProgress) => {
    onProgress(1, 40);
    onProgress(20, 40);
    onProgress(40, 40);
    return Promise.resolve(scoring());
  });
  arrangeScans(false);
  stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  process.exitCode = undefined;
  await rm(base, { recursive: true, force: true });
});

describe("benchmark iteration", () => {
  it("runs the paired scans and gate scoring and records a missed bar", async () => {
    const record = await main(options());

    expect(record).toMatchObject({
      label: "iter-1",
      productSha: "deadbeef",
      lostIds: ["f2"],
      lostInFiltered: 1,
      lostInChecked: 0,
      trackedFiles: 2,
      gateCalls: 2,
      barTaken: false,
      piModel: "pi-model",
    });
    expect(record.filteredShare).toBeCloseTo(0.4);

    const printed = written(stdout);
    expect(printed).toContain("[iter-1] paired product scans");
    expect(printed).toContain("[iter-1] direct gate scoring (2 files)");
    expect(printed).toContain("[iter-1] scored 20/40");
    expect(printed).toContain("[iter-1] scored 40/40");
    expect(printed).not.toContain("scored 1/40");
    expect(printed).toContain("filtered=4 (40.00%) lost=1 (gate=1 noise=0)");
    expect(printed).toContain("bar=NOT_TAKEN");
    expect(printed).toContain(
      "[iter-1] pi baseline: calls=5 attempts=6 in=100 out=10",
    );
    expect(written(stderr)).toContain("bar NOT_TAKEN: filtered=40.00% lost=1");

    const rows = (
      await readFile(join(base, "work", "iterations.jsonl"), "utf8")
    )
      .trim()
      .split("\n");
    expect(rows).toHaveLength(1);
    const evidence = await readFile(evidencePath, "utf8");
    expect(evidence).toContain("deadbeef");
    expect(evidence).not.toContain("{{");
  });

  it("takes the bar when no reference finding is lost in filtered files", async () => {
    arrangeScans(true);
    const record = await main(options());
    expect(record.barTaken).toBe(true);
    expect(record.lostIds).toEqual([]);
    expect(written(stdout)).toContain("bar=TAKEN");
    expect(written(stderr)).not.toContain("bar NOT_TAKEN");
  });

  it("passes the scan request and gate settings through", async () => {
    await main(
      options(["--gate-url", "http://gate.test", "--threshold", "0.3"]),
    );
    const request = boundary.runPairedScans.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      gateUrl: "http://gate.test",
      threshold: 0.3,
      gateModel: "kev-latest",
    });
    expect(request?.cliPath).toMatch(
      /apps\/cli\/dist\/apps\/cli\/src\/cli\.js$/,
    );
    expect(boundary.readGateService).toHaveBeenCalledWith(
      "http://gate.test",
      "kev-latest",
    );
    expect(boundary.scoreCorpus.mock.calls[0]?.[0]).toBe("http://gate.test");
  });

  it("names unscored files and counts iterations from the log", async () => {
    await main(options());
    boundary.scoreCorpus.mockImplementationOnce(() =>
      Promise.resolve(scoring(["u1.ts", "u2.ts"])),
    );
    const second = await main(options());
    expect(second.label).toBe("iter-2");
    expect(written(stderr)).toContain(
      "[iter-2] unscored files (fail-open, excluded from AUC): u1.ts, u2.ts",
    );
    const evidence = await readFile(evidencePath, "utf8");
    expect(evidence).toContain("iter-1");
    expect(evidence).toContain("iter-2");
  });

  it("honours --label and ignores an unreadable iteration log", async () => {
    await mkdir(join(base, "work"), { recursive: true });
    await writeFile(join(base, "work", "iterations.jsonl"), "null\n", "utf8");
    const record = await main(options(["--label", "custom"]));
    expect(record.label).toBe("custom");
    expect(boundary.prepareCorpus.mock.calls[0]?.[2]).toBe("custom");
  });

  it("creates a temporary work directory when none is given", async () => {
    vi.stubEnv("TMPDIR", base);
    const record = await main(
      parseArgs(["--evidence", evidencePath, "--no-oss"], "/repo"),
    );
    expect(record.label).toBe("iter-1");
    const iterDir = boundary.prepareCorpus.mock.calls[0]?.[1] ?? "";
    expect((await readFile(evidencePath, "utf8")).length).toBeGreaterThan(0);
    expect(iterDir).toContain("pi-gate-benchmark-");
  });
});

describe("benchmark preflight", () => {
  it("stops before any work when the CLI is not built", async () => {
    boundary.cliExists = false;
    await expect(main(options())).rejects.toThrow("built CLI missing at");
    expect(boundary.runPairedScans).not.toHaveBeenCalled();
    expect(boundary.readGateService).not.toHaveBeenCalled();
  });

  it.each([undefined, " ".repeat(3)])(
    "requires the key variable named by BENCH_PI_API_KEY_ENV (%j)",
    async (value) => {
      vi.stubEnv("TEST_PI_API_KEY", value);
      await expect(main(options())).rejects.toThrow(
        "TEST_PI_API_KEY is not set",
      );
      expect(boundary.readGateService).not.toHaveBeenCalled();
    },
  );

  it("propagates a changed gate revision", async () => {
    boundary.readGateService.mockRejectedValue(new Error("gate run changed"));
    await expect(main(options())).rejects.toThrow("gate run changed");
    expect(boundary.prepareCorpus).not.toHaveBeenCalled();
  });
});

describe("benchmark entry point", () => {
  it("reports a failed run on stderr and sets a failing exit code", async () => {
    boundary.cliExists = false;
    const savedArgv = process.argv;
    process.argv = [
      savedArgv[0] ?? "node",
      "/somewhere/measure.ts",
      ...argvFor(),
    ];
    try {
      vi.resetModules();
      await import("./measure.js");
      await vi.waitFor(() => {
        expect(process.exitCode).toBe(1);
      });
      expect(written(stderr)).toContain(
        "measure failed: Error: built CLI missing",
      );
    } finally {
      process.argv = savedArgv;
    }
  });
});
