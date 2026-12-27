import { expect, it } from "vitest";

import { matrixServer } from "../../../../cli/src/ui/gates/gate-control-test/outcome-matrix.fixture.js";
import {
  type Sequence,
  sequences,
} from "../../../../cli/src/ui/gates/gate-control-test/write-sequence.fixture.js";
import { finishSkippedLabel, gateLaneOf } from "./gate-lanes.js";

type Step = Sequence["steps"][number];
type Result = Awaited<ReturnType<Awaited<ReturnType<typeof matrixServer>>["check"]>>;

const selected = ({ key }: Step) =>
  key === "oss" ? ["gitleaks", "fio"] : [key.replace("oss:", "")];
const streamOf = (tool: string) => (tool === "fio" || tool === "gitleaks" ? "oss" : tool);
const failed = (step: Step, file: number) =>
  step.outcome === "failure" || (step.outcome === "partial" && file === 1);

// Replay only the test log. The last event belongs to one tool on one file.
// Stopping an in-flight call never clears an earlier error.
const state = (events: readonly Step[], file: number) => {
  const last = events.at(-1);
  if (last === undefined) throw new Error("missing event");
  if (file === 1 && last.outcome === "stop") return interruptedMark(events);
  if (failed(last, file)) return "error";
  return last.outcome === "skip" ? "skipped" : "checked";
};

const interruptedMark = (events: readonly Step[]) => {
  const prior = events.findLast((step) => step.outcome !== "stop");
  return prior !== undefined && failed(prior, 1) ? "error" : "skipped";
};

const fileMark = (states: readonly string[]) => {
  if (states.includes("error")) return "error";
  return states.includes("skipped") ? "skipped" : "clean";
};
const expected = ({ steps }: Sequence) => {
  const tools = [...new Set(steps.flatMap(selected))].map((tool) => {
    const events = steps.filter((step) => selected(step).includes(tool));
    return {
      tool,
      stream: streamOf(tool),
      stopped: events.at(-1)?.outcome === "stop",
      states: [state(events, 0), state(events, 1)],
    };
  });
  const streams = [...new Set(tools.map(({ stream }) => stream))].map((stream) => {
    const members = tools.filter((tool) => tool.stream === stream);
    const verdicts = [0, 1].map((file) => fileMark(members.map((tool) => tool.states[file] ?? "")));
    const finish = members.some((tool) => tool.stopped);
    return { stream, finish, retry: !finish && verdicts.includes("error"), verdicts };
  });
  const files = [0, 1].map((file) => fileMark(tools.map((tool) => tool.states[file] ?? "")));
  const finish = streams.some((stream) => stream.finish);
  const checked = streams.some((stream) => stream.verdicts.includes("clean"));
  const failure = finish || checked ? "▲" : "✕";
  const success = files.includes("skipped") ? "⊘" : "✓";
  const glyph = files.includes("error") ? failure : success;
  return { streams, files, glyph, finish, tools };
};

const counts = (rows: readonly { verdict: string }[]) =>
  ["clean", "skipped", "error"].map((v) => rows.filter((row) => row.verdict === v).length);

const checkFiles = (result: Result, sequence: Sequence) => {
  const { files, glyph, tools } = expected(sequence);
  const label = JSON.stringify(sequence);
  const totals = counts(files.map((verdict) => ({ verdict })));
  expect(result.detail.outcome?.glyph, label).toBe(glyph);
  expect(result.card?.outcome, label).toEqual(result.detail.outcome);
  expect(result.portable.summary.outcome, label).toEqual(result.detail.outcome);
  expect(result.detail.checkedByAll, label).toBe(totals[0]);
  expect(counts(result.rows), label).toEqual(totals);
  expect(counts(result.portable.files), label).toEqual(totals);
  result.rows.forEach((row, index) => {
    expect(row.verdict, label).toBe(files[index]);
    for (const member of tools.filter(({ stream }) => stream === "oss")) {
      const mark = member.states[index];
      const waiting = mark === "skipped" && member.stopped;
      expect(row.tools?.[member.tool], label).toBe(waiting ? "waiting" : mark);
    }
  });
};

const checkFinish = async (result: Result, finish: boolean, label: string) => {
  if (finish) expect((await result.finish()).status, label).toBe(202);
};

const checkActions = async (result: Result, sequence: Sequence) => {
  const { streams, finish } = expected(sequence);
  const label = JSON.stringify(sequence);
  const gates = result.detail.gates ?? {};
  expect(finishSkippedLabel(gates) !== undefined, label).toBe(finish);
  await checkFinish(result, finish, label);
  for (const entry of streams) {
    const { stream, retry, verdicts } = entry;
    const gate = gates[stream];
    if (gate === undefined) throw new Error(label);
    expect(gate.state === "awaiting-finish", label).toBe(entry.finish);
    expect(gateLaneOf(stream, gate, result.detail.status).canRetry, label).toBe(retry);
    if (retry) expect((await result.retry(stream)).status, label).toBe(202);
    const [checked, skipped, errors] = counts(verdicts.map((verdict) => ({ verdict })));
    expect(result.portable.summary.coverage[stream], label).toEqual({ checked, skipped, errors });
  }
};

const checkBatch = async (batch: readonly Sequence[]) => {
  const server = await matrixServer();
  try {
    for (const [i, sequence] of batch.entries()) {
      const result = await server.check(sequence, i);
      checkFiles(result, sequence);
      await checkActions(result, sequence);
    }
  } finally {
    await server.close();
  }
};

it("replays all 625 pairs and 375 seeded triples through history and HTTP", async () => {
  expect(sequences).toHaveLength(1000);
  expect(new Set(sequences.map((sequence) => JSON.stringify(sequence))).size).toBe(1000);
  for (let offset = 0; offset < sequences.length; offset += 50) {
    await checkBatch(sequences.slice(offset, offset + 50));
  }
}, 60_000);

it.each(["changed", "unknown"] as const)("filters %s coverage before paging", async (trace) => {
  const server = await matrixServer();
  try {
    const result = await server.check(trace, 0);
    expect.soft(await result.filtered("clean")).toEqual({ total: 0, items: [] });
    expect
      .soft(await result.filtered("skipped"))
      .toMatchObject({ total: 1, items: [{ verdict: "skipped" }] });
    expect.soft(result.file?.verdict).toBe("skipped");
    expect.soft(result.portable.files[0]?.verdict).toBe("skipped");
    expect(result.detail.outcome?.glyph).not.toBe("✓");
    expect(result.portable.summary.coverage.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
  } finally {
    await server.close();
  }
});

it.each(["skip", "stop"] as const)(
  "does not reuse an obsolete success after %s",
  async (outcome) => {
    const server = await matrixServer();
    try {
      const sequence = {
        steps: [
          { key: "oss:gitleaks", outcome: "success" },
          { key: "oss:gitleaks", outcome },
        ],
      } as const;
      const result = await server.check(sequence, 0);
      expect(result.keys).toHaveLength(outcome === "stop" ? 1 : 0);
    } finally {
      await server.close();
    }
  },
);

it.each([
  ["oss:gitleaks", "oss:fio"],
  ["oss:fio", "oss:gitleaks"],
] as const)("keeps %s clean from an earlier version when %s is added", async (first, second) => {
  const server = await matrixServer();
  try {
    const steps = [
      { key: first, outcome: "success" },
      { key: second, outcome: "success" },
    ] as const;
    const result = await server.check({ earlier: true, steps }, 0);
    checkFiles(result, { steps });
  } finally {
    await server.close();
  }
});

it.each([
  ["oss:gitleaks", "oss:fio", "stop"],
  ["oss:gitleaks", "oss:fio", "failure"],
  ["oss:fio", "oss:gitleaks", "stop"],
  ["oss:fio", "oss:gitleaks", "failure"],
] as const)("keeps earlier %s when added %s succeeds after %s", async (first, second, outcome) => {
  const server = await matrixServer();
  try {
    const steps = [
      { key: first, outcome: "success" },
      { key: second, outcome },
    ] as const;
    const interrupted = await server.check({ earlier: true, steps }, 0);
    const retry = {
      earlier: true,
      steps: [...steps, { key: second, outcome: "success" }],
    } as const;
    checkFiles(await server.check(retry, 1), retry);
    expect(interrupted.rows[1]?.tools).toMatchObject({
      [first.slice(4)]: "checked",
      [second.slice(4)]: outcome === "stop" ? "waiting" : "error",
    });
    expect(interrupted.detail.outcome?.glyph).not.toBe("✓");
  } finally {
    await server.close();
  }
});

it.each([
  ["failure", "success"],
  ["skip", "success"],
  ["success", "failure"],
] as const)("never calls %s from an earlier version, then %s, clean", async (first, second) => {
  const server = await matrixServer();
  try {
    const steps = [
      { key: "oss:gitleaks", outcome: first },
      { key: "oss:fio", outcome: second },
    ] as const;
    const result = await server.check({ earlier: true, steps }, 0);
    expect(result.detail.outcome?.glyph).not.toBe("✓");
    expect(result.rows.map(({ verdict }) => verdict)).not.toContain("clean");
  } finally {
    await server.close();
  }
});

it.each(["failure", "skip"] as const)(
  "keeps a subset %s beside a checked sibling",
  async (outcome) => {
    const server = await matrixServer();
    try {
      const sequence = {
        steps: [
          { key: "oss:fio", outcome },
          { key: "oss:gitleaks", outcome: "success" },
        ],
      } as const;
      const result = await server.check(sequence, 0);
      checkFiles(result, sequence);
      await checkActions(result, sequence);
    } finally {
      await server.close();
    }
  },
);

it("does not mark a routine skip alongside a checked stream successful", async () => {
  const server = await matrixServer();
  try {
    const sequence = {
      steps: [
        { key: "agw", outcome: "skip" },
        { key: "oss", outcome: "success" },
      ],
    } as const;
    const result = await server.check(sequence, 0);
    checkFiles(result, sequence);
    await checkActions(result, sequence);
  } finally {
    await server.close();
  }
});
