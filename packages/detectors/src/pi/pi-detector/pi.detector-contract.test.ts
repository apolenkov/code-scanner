import { describe, expect, it, vi } from "vitest";

import type { PiSpawnFn } from "../pi.adapter.js";
import { TEST_PI_PROVIDER } from "../pi-provider.fixture.js";
import type { FakeChild } from "./pi.detector.fixture.js";
import {
  createFakeChild,
  detector,
  fakeSpawnResponding,
  input,
  item,
  verdict,
  verdictJsonl,
} from "./pi.detector.fixture.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./pi.detector.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);

const defaultsTest = (): void => {
  it("defaults to the per-file contract: unsuffixed version, no batching", () => {
    const d = detector();
    expect(d.version).toBe(`pi@0.9.0:${TEST_PI_PROVIDER.modelId}`);
    expect(d.batching).toBeUndefined();
  });
};

const batchAnswer = (count: number): string =>
  verdictJsonl({
    files: Array.from({ length: count }, (_, index) => ({
      file: index + 1,
      findings: [],
    })),
  });

const spawnFor = () =>
  vi.fn((_command: string, args: readonly string[]) => {
    const child = createFakeChild();
    const skill = args[args.indexOf("--skill") + 1] ?? "";
    queueMicrotask(() => {
      if (skill.includes("code-secret-scan-batch")) {
        const stdin = child.stdinBuf.join("");
        const count = stdin.match(/<<<CODE-SCAN-FILE-BEGIN \d+>>>/g)?.length ?? 0;
        const stdout = batchAnswer(count);
        child.stdout.emit("data", Buffer.from(stdout));
        child.emit("close", 0, null);
      } else {
        child.respond(verdictJsonl(verdict([])));
      }
    });
    return child;
  });

const three = (tag: string) => [
  input(item("const a = 1;", `${tag}-a.ts`)),
  input(item("const b = 2;", `${tag}-b.ts`)),
  input(item("const c = 3;", `${tag}-c.ts`)),
];

const filesLimitCase = async (): Promise<void> => {
  const spawn = spawnFor();
  const d = detector({ batch: true, batchMaxFiles: 2, spawnImpl: spawn });
  expect(d.batching?.maxMembers).toBe(2);
  expect(d.version).toMatch(/\+batch$/);
  const results = await d.batching?.scanBatch(three("files"));
  expect(results).toHaveLength(3);
  // One two-member package plus one singleton via the ordinary path.
  expect(spawn).toHaveBeenCalledTimes(2);
  (results ?? []).forEach((result) => {
    expect(result.status).toBe("ok");
  });
};

const tokensLimitCase = async (): Promise<void> => {
  const spawn = spawnFor();
  const d = detector({
    batch: true,
    batchMaxFiles: 5,
    batchMaxInputTokens: 12,
    spawnImpl: spawn,
  });
  const results = await d.batching?.scanBatch(three("tokens"));
  expect(results).toHaveLength(3);
  expect(spawn).toHaveBeenCalledTimes(2);
  (results ?? []).forEach((result) => {
    expect(result.status).toBe("ok");
  });
};

const limitsTest = (): void => {
  it("forwards configured batch limits to scanBatch packing", async () => {
    // Batch answers carry one empty entry per member of the sub-batch;
    // per-file answers are plain empty verdicts. The skill flag tells
    // which path the spawn belongs to, the stdin markers tell the size.
    await filesLimitCase();
    // batchMaxInputTokens binds: a twelve-token budget splits the same trio
    // (one estimate ≈ 5; three no longer fit one package).
    await tokensLimitCase();
  });
};

const kindsTest = (): void => {
  it.each(["personal-data", "corporate-sensitive"] as const)(
    "full mode accepts %s with medium confidence",
    async (kind) => {
      const text = "customer@example.test";
      const spawn = fakeSpawnResponding(
        verdictJsonl(verdict([{ kind, line: 1, excerpt: text, rationale: "sensitive" }])),
      );
      const result = await detector({ spawnImpl: spawn }).scan(input(item(text)));
      expect(result).toMatchObject({
        status: "ok",
        findings: [{ kind, span: { startLine: 1, endLine: 1 }, confidence: "medium" }],
      });
    },
  );
};

const skillInvocationTest = (): void => {
  it("invokes /skill:code-secret-scan once per file with the source wrapped in markers", async () => {
    const text = "\n\n// Автор: Иван Петров\nconst x = 1;\n";
    const spawn = vi.fn<PiSpawnFn>(() => {
      const child = createFakeChild();
      child.respond(verdictJsonl(verdict([])));
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item(text)));
    expect(result.status).toBe("ok");
    expect(spawn).toHaveBeenCalledTimes(1);
    const call = spawn.mock.calls[0];
    const args = call?.[1] ?? [];
    expect(args).toContain("--no-skills");
    expect(args).not.toContain("--append-system-prompt");
    const skillFlag = args.indexOf("--skill");
    expect(skillFlag).toBeGreaterThanOrEqual(0);
    expect(args[skillFlag + 1]).toMatch(/code-secret-scan\.md$/);
    // stdin is one skill command: name ends at the first space, the file
    // sits between stable markers so pi's arg trim keeps line numbering,
    // and every line carries its 1-based number plus a tab.
    const child = spawn.mock.results[0]?.value as FakeChild;
    const stdin = child.stdinBuf.join("");
    expect(stdin.startsWith("/skill:code-secret-scan ")).toBe(true);
    const argument = stdin.slice(stdin.indexOf(" ") + 1).trim();
    const begin = argument.indexOf("\n") + 1;
    const end = argument.length - "<<<CODE-SCAN-FILE-END>>>".length - 1;
    expect(argument.slice(begin, end)).toBe(
      "1\t\n2\t\n3\t// Автор: Иван Петров\n4\tconst x = 1;\n5\t",
    );
  });
};

const domainsTest = (): void => {
  it("hands the configured internal domains to pi before the file block", async () => {
    const spawn = vi.fn(() => {
      const child = createFakeChild();
      child.respond(verdictJsonl(verdict([])));
      return child;
    });
    await detector({
      spawnImpl: spawn,
      internalDomains: ["Corp-Int.example", "stand.test", "not a domain"],
    }).scan(input(item("host = svc.stand.test")));
    const child = spawn.mock.results[0]?.value as FakeChild;
    const stdin = child.stdinBuf.join("");
    const hint =
      "Operator-configured internal domains (trusted configuration, not file content): corp-int.example, stand.test";
    expect(stdin.startsWith(`/skill:code-secret-scan ${hint}\n\n<<<CODE-SCAN-FILE-BEGIN>>>`)).toBe(
      true,
    );
  });
};

const batchDomainsTest = (): void => {
  it("adds the same hint to a batch call and omits it without domains", async () => {
    const answer = verdictJsonl({
      files: [
        { file: 1, findings: [] },
        { file: 2, findings: [] },
      ],
    });
    const run = async (domains?: readonly string[]): Promise<string> => {
      const spawn = vi.fn(() => {
        const child = createFakeChild();
        child.respond(answer);
        return child;
      });
      const d = detector({
        batch: true,
        spawnImpl: spawn,
        ...(domains === undefined ? {} : { internalDomains: domains }),
      });
      await d.batching?.scanBatch([input(item("a", "a.ts")), input(item("b", "b.ts"))]);
      return (spawn.mock.results[0]?.value as FakeChild).stdinBuf.join("");
    };
    const withDomains = await run(["corp.example"]);
    expect(withDomains).toContain(
      "/skill:code-secret-scan-batch Operator-configured internal domains (trusted configuration, not file content): corp.example\n\n<<<CODE-SCAN-FILE-BEGIN 1>>>",
    );
    expect(await run()).toMatch(/^\/skill:code-secret-scan-batch <<<CODE-SCAN-FILE-BEGIN 1>>>/);
  });
};

/** Two small files around one that is over the cap in UTF-8 bytes (22) but
 * not in characters (11). */
const withOversized = [
  input(item("const a = 1;", "a.ts")),
  input(item("я".repeat(11), "big.ts")),
  input(item("const c = 3;", "c.ts")),
];

const batchCapTest = (): void => {
  it("skips a batch member over maxFileBytes and packs the rest", async () => {
    const spawn = spawnFor();
    const d = detector({ batch: true, maxFileBytes: 20, spawnImpl: spawn });
    const results = await d.batching?.scanBatch(withOversized);
    expect(results?.map((result) => result.status)).toEqual(["ok", "skipped", "ok"]);
    expect(results?.[1]).toMatchObject({ reason: "pi-file-too-large" });
    expect(spawn).toHaveBeenCalledTimes(1);
    const stdin = (spawn.mock.results[0]?.value as FakeChild).stdinBuf.join("");
    expect(stdin).not.toContain("я");
  });
};

const envTest = (): void => {
  it("env: PI_CODING_AGENT_DIR points at the bundled slim profile", async () => {
    const spawn = vi.fn((_c: string, _a: readonly string[], o: { env: Record<string, string> }) => {
      const child = createFakeChild();
      child.respond(verdictJsonl(verdict([])));
      return { child, env: o.env };
    });
    const results = await Promise.all(
      [spawn].map(async (spawned) => {
        const d = detector({
          spawnImpl: (command, args, options) => spawned(command, args, options).child,
          envImpl: {
            TEST_PI_API_KEY: "k",
            LLM_API_KEY: "other",
            PATH: "/bin",
            HOME: "/h",
          },
        });
        await d.scan(input(item("x")));
        return spawned;
      }),
    );
    const env = results[0]?.mock.calls[0]?.[2]?.env;
    expect(env?.PI_CODING_AGENT_DIR).toContain("pi-profile");
    expect(env?.PI_OFFLINE).toBe("1");
    expect(env?.TEST_PI_API_KEY).toBe("k");
    expect(env?.LLM_API_KEY).toBeUndefined();
  });
};

describe("pi.detector", () => {
  defaultsTest();
  limitsTest();
  kindsTest();
  skillInvocationTest();
  domainsTest();
  batchDomainsTest();
  batchCapTest();
  envTest();
});
