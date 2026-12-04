import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  readFindings,
  readGateService,
  readSummary,
  runPairedScans,
} from "./product-scan.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "product-scan-"));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const stubModels = (body: unknown, status = 200) => {
  const stub = vi.fn((_input: unknown, _init?: unknown) =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
    ),
  );
  vi.stubGlobal("fetch", stub);
  return stub;
};

const GOOD_ENTRY = {
  name: "gate-alias",
  run: "jaredpalmer/kev-4b",
  base: "base-model",
  release_date: "2026-10-07",
  backend: "backend",
  dtype: "bf16",
  temperature: 0.5,
};

describe("readGateService", () => {
  it("pins the served weights and reads provenance from /v1/models", async () => {
    const stub = stubModels({ models: [{ name: "other" }, GOOD_ENTRY] });
    const service = await readGateService("http://gate.test/", "gate-alias");
    expect(service).toEqual({
      name: "gate-alias",
      run: "jaredpalmer/kev-4b",
      base: "base-model",
      releaseDate: "2026-10-07",
      backend: "backend",
      dtype: "bf16",
      temperature: 0.5,
    });
    expect(stub.mock.calls[0]?.[0]).toBe("http://gate.test/v1/models");
  });

  it("defaults missing provenance fields", async () => {
    stubModels({
      models: [{ name: "gate-alias", run: "jaredpalmer/kev-4b" }],
    });
    expect(await readGateService("http://gate.test", "gate-alias")).toEqual({
      name: "gate-alias",
      run: "jaredpalmer/kev-4b",
      base: "",
      releaseDate: "",
      backend: "",
      dtype: "",
      temperature: 0,
    });
  });

  it("fails on an HTTP error", async () => {
    stubModels("{}", 503);
    await expect(readGateService("http://gate.test", "m")).rejects.toThrow(
      "gate /v1/models -> HTTP 503",
    );
  });

  it.each([["[]"], ['{"models":"x"}'], ['{"other":1}']])(
    "rejects a malformed body %s",
    async (body) => {
      stubModels(body);
      await expect(readGateService("http://gate.test", "m")).rejects.toThrow(
        "gate /v1/models: bad shape",
      );
    },
  );

  it("fails when the model is absent or not an object entry", async () => {
    stubModels({ models: ["gate-alias", { name: "other" }] });
    await expect(
      readGateService("http://gate.test", "gate-alias"),
    ).rejects.toThrow("gate model gate-alias not in /v1/models");
  });

  it("fails when the served run is not the pinned one", async () => {
    stubModels({ models: [{ ...GOOD_ENTRY, run: "someone/else" }] });
    await expect(
      readGateService("http://gate.test", "gate-alias"),
    ).rejects.toThrow("gate run changed: someone/else");
  });
});

const fakeCli = async (): Promise<string> => {
  const path = join(dir, "cli.mjs");
  await writeFile(
    path,
    `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
const out = argv[argv.indexOf("--out") + 1];
mkdirSync(out, { recursive: true });
if (existsSync("fail-reference") && !argv.includes("--pi-gate-url")) {
  process.exit(2);
}
writeFileSync(join(out, "call.json"), JSON.stringify({
  argv,
  history: process.env.CODESCAN_HISTORY_PATH,
  key: process.env.TEST_PI_API_KEY,
  config: readFileSync(argv[argv.indexOf("--config") + 1], "utf8"),
  leak: process.env.BENCH_LEAK,
}));
`,
    "utf8",
  );
  return path;
};

const request = (cliPath: string) => ({
  cliPath,
  repoDir: dir,
  baseDir: join(dir, "base"),
  gatedDir: join(dir, "gated"),
  baseHistory: join(dir, "base.db"),
  gateHistory: join(dir, "gate.db"),
  gateUrl: "http://gate.test",
  threshold: 0.25,
  gateModel: "gate-alias",
});

const readCall = async (reportDir: string) =>
  JSON.parse(await readFile(join(reportDir, "call.json"), "utf8")) as {
    argv: string[];
    history: string;
    key?: string;
    config: string;
    leak?: string;
  };

const stubProvider = () => {
  vi.stubEnv("BENCH_PI_PROVIDER_ID", "test-provider");
  vi.stubEnv("BENCH_PI_API_KEY_ENV", "TEST_PI_API_KEY");
  vi.stubEnv("BENCH_PI_MODEL_ID", "test/model-1");
};

describe("runPairedScans", () => {
  it("scans the corpus without and then with the gate, with a minimal env", async () => {
    stubProvider();
    vi.stubEnv("TEST_PI_API_KEY", "synthetic-key");
    vi.stubEnv("BENCH_LEAK", "must-not-pass");
    const scans = await runPairedScans(request(await fakeCli()));
    expect(scans).toEqual({
      baseDir: join(dir, "base"),
      gatedDir: join(dir, "gated"),
    });

    const base = await readCall(scans.baseDir);
    const gated = await readCall(scans.gatedDir);
    expect(base.argv).toEqual([
      "scan",
      dir,
      "--streams",
      "pi",
      "--config",
      expect.stringMatching(/pi\.config\.json$/),
      "--no-fail",
      "--out",
      join(dir, "base"),
    ]);
    expect(JSON.parse(base.config)).toEqual({
      pi: {
        providerId: "test-provider",
        apiKeyEnv: "TEST_PI_API_KEY",
        modelId: "test/model-1",
      },
    });
    expect(gated.argv).toEqual([
      "scan",
      dir,
      "--streams",
      "pi",
      "--config",
      expect.stringMatching(/pi\.config\.json$/),
      "--no-fail",
      "--out",
      join(dir, "gated"),
      "--pi-gate-url",
      "http://gate.test",
      "--pi-gate-threshold",
      "0.25",
      "--pi-gate-model",
      "gate-alias",
    ]);
    expect(base.history).toBe(join(dir, "base.db"));
    expect(gated.history).toBe(join(dir, "gate.db"));
    expect(gated.key).toBe("synthetic-key");
    expect(gated.leak).toBeUndefined();
  });

  it("omits allow-listed variables that are not set", async () => {
    stubProvider();
    vi.stubEnv("TEST_PI_API_KEY", undefined);
    const scans = await runPairedScans(request(await fakeCli()));
    expect((await readCall(scans.baseDir)).key).toBeUndefined();
  });

  it("stops before the gated scan when the reference scan fails", async () => {
    stubProvider();
    await writeFile(join(dir, "fail-reference"), "", "utf8");
    await expect(runPairedScans(request(await fakeCli()))).rejects.toThrow(
      "command exited with code 2",
    );
    await expect(access(join(dir, "gated"))).rejects.toThrow();
  });
});

describe("readSummary", () => {
  const writeSummary = (body: unknown) =>
    writeFile(join(dir, "summary.json"), JSON.stringify(body), "utf8");

  it("extracts usage, coverage and provenance", async () => {
    await writeSummary({
      usage: { piCalls: 3, piAttempts: 4, piTokens: { input: 10, output: 2 } },
      piCoverage: { eligible: 9, selected: 8, checked: 7, notSelected: 1 },
      piProvenance: {
        modelId: "m",
        modelRevision: "r",
        detectorVersion: "d",
      },
    });
    expect(await readSummary(dir)).toEqual({
      piCalls: 3,
      piAttempts: 4,
      piIn: 10,
      piOut: 2,
      eligible: 9,
      selected: 8,
      checked: 7,
      notSelected: 1,
      modelId: "m",
      modelRevision: "r",
      detectorVersion: "d",
    });
  });

  it("falls back to zeros and unknown for absent or mistyped sections", async () => {
    await writeSummary({
      usage: { piCalls: "3", piTokens: [] },
      piCoverage: null,
      piProvenance: { modelId: 7 },
    });
    expect(await readSummary(dir)).toEqual({
      piCalls: 0,
      piAttempts: 0,
      piIn: 0,
      piOut: 0,
      eligible: 0,
      selected: 0,
      checked: 0,
      notSelected: 0,
      modelId: "unknown",
      modelRevision: "unknown",
      detectorVersion: "unknown",
    });
  });

  it("rejects a non-object summary", async () => {
    await writeSummary([]);
    await expect(readSummary(dir)).rejects.toThrow("summary.json: bad shape");
  });
});

describe("readFindings", () => {
  const writeFindings = (body: unknown) =>
    writeFile(join(dir, "findings.json"), JSON.stringify(body), "utf8");

  it("indexes Pi findings by path and lists files the gate skipped", async () => {
    await writeFindings({
      findings: [
        { id: "a", detectors: ["pi", "regex"], paths: ["x.ts", "y.ts"] },
        { id: "b", detectors: ["pi"], paths: ["x.ts", 5] },
        { id: "c", detectors: ["regex"], paths: ["z.ts"] },
        { id: "d", paths: ["w.ts"] },
        { id: "e", detectors: ["pi"] },
        "junk",
      ],
      files: [
        { path: "x.ts", piStatus: "not-selected" },
        { path: "y.ts", piStatus: "checked" },
        { piStatus: "not-selected" },
        null,
      ],
    });
    const out = await readFindings(dir);
    expect(out.piIds).toEqual(["a", "b", "e"]);
    expect(out.byPath.get("x.ts")).toEqual(["a", "b"]);
    expect(out.byPath.get("y.ts")).toEqual(["a"]);
    expect(out.byPath.has("z.ts")).toBe(false);
    expect(out.pathsById.get("b")).toEqual(["x.ts"]);
    expect(out.pathsById.get("e")).toEqual([]);
    expect(out.notSelectedPaths).toEqual(["x.ts"]);
  });

  it("treats missing findings and files as empty", async () => {
    await writeFindings({ findings: "x" });
    const out = await readFindings(dir);
    expect(out.piIds).toEqual([]);
    expect(out.notSelectedPaths).toEqual([]);
  });

  it("rejects a non-object findings document", async () => {
    await writeFindings("x");
    await expect(readFindings(dir)).rejects.toThrow("findings.json: bad shape");
  });
});
