import { mkdtempDisposableSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { runSteps } from "./runner.ts";
import type { CheckStep } from "./steps.ts";

// Real child processes record their start and finish. Four ordinary children wait for each
// other, so the test cannot pass with a runner that silently serializes all work.
const PROBE = `
  import { appendFileSync, existsSync, writeFileSync } from "node:fs";
  import { join } from "node:path";
  import { setTimeout } from "node:timers/promises";
  const { root, id, before, peers, code } = JSON.parse(process.argv[1]);
  const marker = (name, event) => join(root, name + "." + event);
  const record = (event) => {
    appendFileSync(join(root, "events"), id + ":" + event + "\\n");
    writeFileSync(marker(id, event), "");
  };
  record("start");
  const ready = before.every(name => existsSync(marker(name, "end")));
  const deadline = Date.now() + 10000;
  while (!peers.every(name => existsSync(marker(name, "start")))) {
    if (Date.now() >= deadline) process.exit(8);
    await setTimeout(10);
  }
  record("end");
  process.exitCode = ready ? code : 9;
`;

interface ProbeOptions {
  readonly before?: readonly string[];
  readonly peers?: readonly string[];
  readonly code?: number;
  readonly phase?: number;
}

const probe = (root: string, id: string, options: ProbeOptions = {}): CheckStep => ({
  id,
  phase: options.phase ?? 1,
  command: process.execPath,
  args: [
    "--input-type=module",
    "-e",
    PROBE,
    JSON.stringify({ root, id, before: [], peers: [], code: 0, ...options }),
  ],
});

const ORDINARY = ["first", "second", "third", "fourth"];

const stepsForProbe = (root: string): readonly CheckStep[] => [
  probe(root, "lint"),
  ...ORDINARY.map((id) => probe(root, id, { before: ["lint"], peers: ORDINARY })),
  probe(root, "test:ci", { before: ORDINARY, code: 3 }),
  probe(root, "typecheck", { before: ["test:ci"] }),
  probe(root, "docs:diagrams", { before: ["typecheck"] }),
  probe(root, "last", { before: ["docs:diagrams"] }),
  probe(root, "later", { phase: 2 }),
];

const expectExclusiveOrder = (messages: readonly string[]): void => {
  // A start is logged before spawn, while an OK is logged only after the child exits.
  const lintEnd = messages.findIndex((message) => message.startsWith("[ok] lint ("));
  const firstStart = messages.findIndex((message) => message.startsWith("[start] first:"));
  expect(lintEnd).toBeGreaterThanOrEqual(0);
  expect(firstStart).toBeGreaterThan(lintEnd);
};

const expectChildEvents = (root: string, steps: readonly CheckStep[]): void => {
  const events = readFileSync(join(root, "events"), "utf8").trim().split("\n");
  const expected = steps.slice(0, -1).flatMap(({ id }) => [`${id}:start`, `${id}:end`]);
  expect(events.toSorted()).toEqual(expected.toSorted());
  const lastStart = Math.max(...ORDINARY.map((id) => events.indexOf(`${id}:start`)));
  const firstEnd = Math.min(...ORDINARY.map((id) => events.indexOf(`${id}:end`)));
  expect(lastStart).toBeLessThan(firstEnd);
};

test(
  "heavy checks run alone but ordinary checks still share the pool",
  { timeout: 30_000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "check-pool-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const steps = stepsForProbe(root);
      const summary = await runSteps(steps);
      expectExclusiveOrder(log.mock.calls.map(([message]) => String(message)));
      expect(summary.failed).toEqual(["test:ci"]);
      expect(summary.skipped).toEqual([]);
      expect(summary.passed.toSorted()).toEqual([
        "docs:diagrams",
        "first",
        "fourth",
        "last",
        "lint",
        "second",
        "third",
        "typecheck",
      ]);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("[fail] test:ci exited 3"));
      expectChildEvents(root, steps);
      expect(error).toHaveBeenCalledWith("[stop] later phases skipped after a failed check");
    } finally {
      log.mockRestore();
      error.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["test:ci", "typecheck", "lint", "docs:diagrams"])(
  "%s waits for the previous pool and finishes before the next one starts",
  async (id) => {
    const dir = mkdtempDisposableSync(join(tmpdir(), "exclusive-"));
    const root = dir.path;
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const summary = await runSteps([
        probe(root, "before"),
        probe(root, id),
        probe(root, "after"),
      ]);
      expect(summary.passed).toEqual(["before", id, "after"]);
      // Ignore the command and elapsed time, but keep the colon in test:ci.
      const events = log.mock.calls.map(([message]) => String(message).split(/: | \(/u, 1)[0]);
      const order = ["before", id, "after"];
      expect(events).toEqual(order.flatMap((name) => [`[start] ${name}`, `[ok] ${name}`]));
    } finally {
      log.mockRestore();
      dir.remove();
    }
  },
);
