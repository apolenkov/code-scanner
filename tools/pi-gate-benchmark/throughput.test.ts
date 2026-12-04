import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import { piCall } from "./pi-batch-call.js";
import { main } from "./throughput.js";

// Pi is never started and no network is used: Pi arms are a stub, direct
// arms talk to a stubbed fetch.
vi.mock("./pi-batch-call.js", () => ({ piCall: vi.fn() }));

const exec = promisify(execFile);

describe("throughput CLI validation", { timeout: 30_000 }, () => {
  it.each(["0", "abc", "-1", "1.5"])(
    "rejects concurrency %s before corpus or records exist",
    async (concurrency) => {
      const dir = await mkdtemp(join(tmpdir(), "throughput-invalid-"));
      const out = join(dir, "measurement");
      try {
        const failure: unknown = await exec(
          process.execPath,
          [
            "--import",
            "tsx",
            "tools/pi-gate-benchmark/throughput.ts",
            "--out",
            out,
            `--conc=${concurrency}`,
            "--rounds",
            "0",
          ],
          { cwd: process.cwd(), timeout: 20_000 },
        ).then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(Error);
        if (!(failure instanceof Error) || !("stderr" in failure)) {
          throw new Error("expected a failed throughput subprocess");
        }
        expect(failure.stderr).toContain(
          "--conc must be a positive safe integer",
        );
        await expect(access(out)).rejects.toMatchObject({ code: "ENOENT" });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});

interface ArmRecord {
  arm: string;
  round: number;
  conc: number;
  calls: number;
  errors: number;
  codes: string[];
  input: number;
  output: number;
  missed: string[];
  sensitive: number;
  clean: number;
  borderline: number;
}
interface ChatRequest {
  model: string;
  messages: { role: string; content: string }[];
}

const BATCH_BEGIN = "<<<CODE-SCAN-FILE-BEGIN";
const bodies: ChatRequest[] = [];

// A complete, finding-free answer for however many members the request holds.
// The real package follows the last "file 1" marker (the skill body may
// mention markers as well).
const answerFor = (request: ChatRequest): Response => {
  const content = request.messages.at(-1)?.content ?? "";
  const members = content.slice(content.lastIndexOf(`${BATCH_BEGIN} 1>>>`));
  const files = Array.from(
    { length: members.split(BATCH_BEGIN).length - 1 },
    (_, i) => ({ file: i + 1, findings: [] }),
  );
  return Response.json({
    choices: [
      {
        message: { content: JSON.stringify({ files }) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 9, completion_tokens: 2 },
  });
};

const stubFetch = (status = 200): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      const request = JSON.parse(init?.body as string) as ChatRequest;
      bodies.push(request);
      return Promise.resolve(
        status === 200 ? answerFor(request) : new Response("{}", { status }),
      );
    }),
  );
};

describe("throughput main", { timeout: 120_000 }, () => {
  let dir: string;
  let stdout: MockInstance<typeof process.stdout.write>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "throughput-main-"));
    bodies.length = 0;
    vi.stubEnv("LLM_API_KEY", "synthetic-test-key");
    vi.stubEnv("LLM_MODEL", "model-a");
    vi.stubEnv("LLM_COMPARISON_MODEL", "model-b");
    stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    // Pi flags the first non-blank line of the first member of every batch.
    vi.mocked(piCall).mockImplementation((texts) => {
      const lines = (texts[0] ?? "").split("\n");
      const index = lines.findIndex((line) => line.trim() !== "");
      return Promise.resolve({
        usage: { input: 5, output: 1 },
        entries: texts.map((_, i) => ({
          file: i + 1,
          findings:
            i === 0 && index !== -1
              ? [
                  {
                    kind: "credential-secret" as const,
                    line: index + 1,
                    excerpt: lines[index]?.trim() ?? "",
                    rationale: "synthetic",
                  },
                ]
              : [],
        })),
      });
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.mocked(piCall).mockReset();
    stdout.mockRestore();
    await rm(dir, { recursive: true, force: true });
  });

  const records = async (conc: number): Promise<ArmRecord[]> =>
    JSON.parse(
      await readFile(join(dir, `throughput-c${conc}.json`), "utf8"),
    ) as ArmRecord[];

  it("runs every arm each round and keeps Pi and direct request parity", async () => {
    stubFetch();
    const systemFile = join(dir, "system.txt");
    await writeFile(systemFile, "SYNTHETIC SYSTEM PROMPT");
    vi.stubEnv("PI_SYSTEM_FILE", systemFile);
    const arms = [
      "pi-low",
      "pi-off",
      "primary-none",
      "primary-sys",
      "primary-par",
      "comparison-none",
    ];
    await main([
      "--out",
      dir,
      "--conc",
      "2",
      "--rounds",
      "2",
      "--arms",
      arms.join(","),
    ]);

    const all = await records(2);
    expect(all).toHaveLength(arms.length * 2);
    for (const round of [1, 2]) {
      expect(
        all
          .filter((r) => r.round === round)
          .map((r) => r.arm)
          .sort(),
      ).toEqual([...arms].sort());
    }
    expect(all.every((r) => r.conc === 2 && r.errors === 0)).toBe(true);
    expect(all.every((r) => r.calls === all[0]?.calls)).toBe(true);
    // One JSON line per record on stdout.
    expect(stdout).toHaveBeenCalledTimes(all.length);

    // Pi arms: Pi's own thinking level; flagged members come from verified findings.
    const thinking = vi.mocked(piCall).mock.calls.map((call) => call[1]);
    expect(new Set(thinking)).toEqual(new Set(["low", "off"]));
    const pi = all.filter((r) => r.arm === "pi-low");
    expect(pi.every((r) => r.sensitive + r.clean + r.borderline > 0)).toBe(
      true,
    );
    // Direct arms answer without findings: every sensitive file is missed.
    const direct = all.filter((r) => r.arm === "comparison-none");
    expect(direct.every((r) => r.sensitive === 0 && r.missed.length > 0)).toBe(
      true,
    );
    expect(direct.every((r) => r.input > 0 && r.output > 0)).toBe(true);

    // Direct arm parity levels: none -> user message only, system -> + system
    // message from PI_SYSTEM_FILE, full -> + Pi's skill wrapper.
    const models = new Set(bodies.map((b) => b.model));
    expect(models).toEqual(new Set(["model-a", "model-b"]));
    const systemMessages = bodies.filter(
      (b) => b.messages[0]?.role === "system",
    );
    expect(systemMessages.length).toBeGreaterThan(0);
    expect(
      systemMessages.every(
        (b) => b.messages[0]?.content === "SYNTHETIC SYSTEM PROMPT",
      ),
    ).toBe(true);
    const wrapped = bodies.filter((b) =>
      b.messages
        .at(-1)
        ?.content.startsWith('<skill name="code-secret-scan-batch"'),
    );
    expect(wrapped.length).toBeGreaterThan(0);
    expect(
      bodies.some((b) => b.messages.length === 1 && !wrapped.includes(b)),
    ).toBe(true);
  });

  it("counts failed calls and sends no system message without PI_SYSTEM_FILE", async () => {
    vi.stubEnv("PI_SYSTEM_FILE", undefined);
    stubFetch(503);
    await main([
      "--out",
      dir,
      "--conc",
      "1",
      "--rounds",
      "1",
      "--arms",
      "primary-sys",
    ]);
    const [record] = await records(1);
    expect(record?.errors).toBe(record?.calls);
    expect(record?.codes.every((code) => code === "direct-http")).toBe(true);
    expect(record?.input).toBe(0);
    expect(bodies.length).toBeGreaterThan(0);
    expect(
      bodies.every((b) => b.messages.every((m) => m.role !== "system")),
    ).toBe(true);
  });

  it("rejects an unknown arm and a missing --out", async () => {
    await expect(
      main(["--out", dir, "--rounds", "1", "--arms", "nope"]),
    ).rejects.toThrow("unknown arm nope");
    await expect(main([])).rejects.toThrow("--out is required");
  });
});
