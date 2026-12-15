import { describe, expect, it } from "vitest";

import { parsePiJsonl } from "./jsonl-parse.js";

const event = (payload: unknown): string => JSON.stringify(payload);

interface MessageEndOptions {
  readonly stopReason?: string;
  readonly usage?: Record<string, unknown>;
  readonly model?: string;
}

const messageEnd = (text: string, options: MessageEndOptions = {}): string =>
  event({
    type: "message_end",
    message: {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text },
      ],
      model: options.model ?? "gateway/model-a",
      usage: options.usage ?? { input: 10, output: 5 },
      stopReason: options.stopReason ?? "stop",
    },
  });

const failedStep = (): string =>
  messageEnd("temporary failure", {
    stopReason: "error",
    usage: { input: 11, output: 3, cacheRead: 7, cacheWrite: 5, reasoning: 2 },
    model: "retry-model",
  });

const toolCallStep = (): string =>
  messageEnd("tool step", {
    stopReason: "toolUse",
    usage: { input: 13, output: 4, cacheRead: 17, cacheWrite: 19, reasoning: 3 },
  });

const finalStep = (): string =>
  messageEnd('{"findings":[]}', {
    stopReason: "stop",
    usage: {
      input: 23,
      output: 6,
      cacheRead: 29,
      cacheWrite: 31,
      reasoning: 4,
      cacheWrite1h: 9,
      totalTokens: 89,
    },
  });

const noiseEvents = (): readonly string[] => [
  event({
    type: "turn_end",
    message: { role: "assistant", usage: { input: 997, output: 991 } },
    toolResults: [],
  }),
  event({ type: "auto_retry_start", attempt: 1 }),
  event({
    type: "message_end",
    message: { role: "toolResult", usage: { input: 997, output: 991 } },
  }),
  event({
    type: "message_end",
    message: { role: "user", usage: { input: 983, output: 977 } },
  }),
  event({
    type: "message_update",
    usage: { input: 983, output: 977 },
    assistantMessageEvent: { type: "text_delta", delta: "ignored" },
  }),
  event({
    type: "turn_end",
    message: { role: "assistant", usage: { input: 971, output: 967 } },
    toolResults: [],
  }),
  event({ type: "agent_settled" }),
];

const sumsStepsTest = (): void => {
  it("sums completed assistant steps while keeping the final verdict", () => {
    const stdout = [
      failedStep(),
      noiseEvents()[0],
      noiseEvents()[1],
      toolCallStep(),
      noiseEvents()[2],
      noiseEvents()[3],
      finalStep(),
      noiseEvents()[4],
      noiseEvents()[5],
      noiseEvents()[6],
    ].join("\n");
    expect(parsePiJsonl(stdout)).toEqual({
      text: '{"findings":[]}',
      stopReason: "stop",
      model: "gateway/model-a",
      usage: { input: 155, output: 13 },
    });
  });
};

const ignoresOtherRolesTest = (): void => {
  it.each(["user", "toolResult", "custom", undefined])(
    "ignores a completed non-assistant message with role %s",
    (role) => {
      const other = event({
        type: "message_end",
        message: {
          role,
          content: [{ type: "text", text: "not a verdict" }],
          usage: { input: 997, output: 991 },
          stopReason: "error",
          model: "other-model",
        },
      });
      expect(parsePiJsonl(other)).toBeUndefined();
      expect(parsePiJsonl([messageEnd("final"), other].join("\n"))).toEqual({
        text: "final",
        stopReason: "stop",
        model: "gateway/model-a",
        usage: { input: 10, output: 5 },
      });
    },
  );
};

const unsafeTotalTest = (): void => {
  it.each([
    [
      { input: Number.MAX_SAFE_INTEGER, output: 2 },
      { input: 0, output: 7 },
    ],
    [
      { input: 2, output: Number.MAX_SAFE_INTEGER },
      { input: 12, output: 0 },
    ],
  ])("rejects an unsafe total across assistant steps", (first, expected) => {
    expect(
      parsePiJsonl(
        [messageEnd("first", { stopReason: "error", usage: first }), messageEnd("final")].join(
          "\n",
        ),
      )?.usage,
    ).toEqual(expected);
  });
};

const normalizedUsageTest = (): void => {
  it("counts normalized cache reads and writes once as input tokens", () => {
    const stdout = event({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: '{"findings":[]}' }],
        api: "openai-completions",
        provider: "gateway",
        model: "synthetic-model",
        timestamp: 1,
        stopReason: "stop",
        usage: {
          input: 100,
          output: 20,
          cacheRead: 50,
          cacheWrite: 25,
          cacheWrite1h: 10,
          reasoning: 5,
          totalTokens: 195,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
    });
    expect(parsePiJsonl(stdout)?.usage).toEqual({ input: 175, output: 20 });
  });
};

const badCacheCounterTest = (): void => {
  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["unsafe", Number.MAX_SAFE_INTEGER + 2],
    ["string", "50"],
    ["null", null],
  ])("keeps valid counters when a cache counter is %s", (_name, bad) => {
    expect(
      parsePiJsonl(
        messageEnd("x", {
          stopReason: "stop",
          usage: { input: 10, output: 5, cacheRead: bad, cacheWrite: 7 },
        }),
      )?.usage,
    ).toEqual({ input: 17, output: 5 });
  });
};

const nonfiniteCounterTest = (): void => {
  it("preserves valid input when JSON parses a nonfinite cache counter", () => {
    const stdout = messageEnd("x", {
      stopReason: "stop",
      usage: { input: 10, output: 5, cacheRead: 1 },
    }).replace('"cacheRead":1', '"cacheRead":1e999');
    expect(parsePiJsonl(stdout)?.usage).toEqual({ input: 10, output: 5 });
  });
};

const invalidCacheWriteTest = (): void => {
  it("ignores an invalid cache write without dropping valid input", () => {
    expect(
      parsePiJsonl(
        messageEnd("x", {
          stopReason: "stop",
          usage: { input: 10, output: 5, cacheWrite: -1 },
        }),
      )?.usage,
    ).toEqual({ input: 10, output: 5 });
  });
};

const inputOverflowTest = (): void => {
  it("rejects an input sum above the safe integer limit", () => {
    expect(
      parsePiJsonl(
        messageEnd("x", {
          stopReason: "stop",
          usage: {
            input: Number.MAX_SAFE_INTEGER,
            output: 5,
            cacheRead: 1,
            cacheWrite: 0,
          },
        }),
      )?.usage,
    ).toEqual({ input: 0, output: 5 });
  });
};

const concatenatesTextTest = (): void => {
  it("concatenates multiple content[] text chunks", () => {
    const stdout = event({
      type: "message_end",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "part1 " },
          { type: "thinking", thinking: "…" },
          { type: "text", text: "part2" },
        ],
        stopReason: "stop",
      },
    });
    expect(parsePiJsonl(stdout)?.text).toBe("part1 part2");
  });
};

const noMessageTest = (): void => {
  it("no message_end → undefined", () => {
    const stdout = [event({ type: "message_update" }), event({ type: "agent_settled" })].join("\n");
    expect(parsePiJsonl(stdout)).toBeUndefined();
  });
};

const unparseableTest = (): void => {
  it("unparseable lines are skipped", () => {
    const stdout = ["not json", messageEnd("ok"), "{"].join("\n");
    expect(parsePiJsonl(stdout)?.text).toBe("ok");
  });
};

const emptyStdoutTest = (): void => {
  it("empty stdout → undefined", () => {
    expect(parsePiJsonl("")).toBeUndefined();
  });
};

const badUsageCounterTest = (): void => {
  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["above MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER + 2],
  ])("does not count a %s usage counter", (_name, bad) => {
    const message = parsePiJsonl(
      messageEnd("x", { stopReason: "stop", usage: { input: bad, output: 7 } }),
    );
    expect(message?.usage).toEqual({ input: 0, output: 7 });
  });
};

const missingInputTest = (): void => {
  it("defaults a missing input counter to 0", () => {
    expect(
      parsePiJsonl(messageEnd("x", { stopReason: "stop", usage: { output: 7 } }))?.usage,
    ).toEqual({
      input: 0,
      output: 7,
    });
  });
};

const zeroCountersTest = (): void => {
  it("keeps zero and integer counters", () => {
    expect(
      parsePiJsonl(messageEnd("x", { stopReason: "stop", usage: { input: 0, output: 42 } }))?.usage,
    ).toEqual({
      input: 0,
      output: 42,
    });
  });
};

const errorMessageTest = (): void => {
  it("keeps the provider's errorMessage only when it is a string", () => {
    const withError = (errorMessage: unknown): string =>
      event({
        type: "message_end",
        message: {
          role: "assistant",
          content: [],
          usage: { input: 0, output: 0 },
          stopReason: "error",
          errorMessage,
        },
      });
    expect(parsePiJsonl(withError("400: context too long"))?.errorMessage).toBe(
      "400: context too long",
    );
    expect(parsePiJsonl(withError({ code: 400 }))).not.toHaveProperty("errorMessage");
    expect(parsePiJsonl(messageEnd("x", { stopReason: "error" }))).not.toHaveProperty(
      "errorMessage",
    );
  });
};

describe("parsePiJsonl", () => {
  sumsStepsTest();
  ignoresOtherRolesTest();
  unsafeTotalTest();
  normalizedUsageTest();
  badCacheCounterTest();
  nonfiniteCounterTest();
  invalidCacheWriteTest();
  inputOverflowTest();
  concatenatesTextTest();
  noMessageTest();
  unparseableTest();
  emptyStdoutTest();
  badUsageCounterTest();
  missingInputTest();
  zeroCountersTest();
  errorMessageTest();
});
