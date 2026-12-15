/** Parser for pi `--mode json` stdout: final state from the last assistant
 * `message_end`, usage from all completed assistant messages.
 * Pi normalized format (verified with 0.99.1): each line is `{type, ...}`;
 * `message_end.message` carries `content[]`, `usage`, `stopReason`,
 * `model`. */

/** Final assistant message with usage of all completed assistant steps. */
export interface PiAssistantMessage {
  /** Concatenation of all text chunks of the final message. */
  readonly text: string;
  readonly stopReason: string;
  readonly model: string | undefined;
  /** All completed assistant steps; input includes cache reads/writes once. */
  readonly usage: { readonly input: number; readonly output: number };
  /** The provider's error text pi attaches to a `stopReason: "error"`
   * message. Provider-controlled: only ever matched against fixed
   * patterns (pi-message.ts), never stored or echoed. */
  readonly errorMessage?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Token counters are safe non-negative integers; anything else counts as 0. */
const asTokenCount = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

const messageOf = (event: unknown): Record<string, unknown> | undefined => {
  if (!isRecord(event) || event.type !== "message_end" || !isRecord(event.message)) {
    return undefined;
  }
  return event.message.role === "assistant" ? event.message : undefined;
};

const assistantText = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .filter(
          (part): part is { readonly text: string } =>
            isRecord(part) && part.type === "text" && typeof part.text === "string",
        )
        .map((part) => part.text)
        .join("")
    : "";

const stringOr = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;

const usageOf = (raw: unknown): PiAssistantMessage["usage"] => {
  const usage = isRecord(raw) ? raw : {};
  return {
    input: asTokenCount(
      asTokenCount(usage.input) + asTokenCount(usage.cacheRead) + asTokenCount(usage.cacheWrite),
    ),
    output: asTokenCount(usage.output),
  };
};

const errorField = (value: unknown): { readonly errorMessage?: string } =>
  typeof value === "string" ? { errorMessage: value } : {};

const toAssistantMessage = (event: unknown): PiAssistantMessage | undefined => {
  const message = messageOf(event);
  if (message === undefined) {
    return undefined;
  }
  return {
    text: assistantText(message.content),
    stopReason: stringOr(message.stopReason, ""),
    model: typeof message.model === "string" ? message.model : undefined,
    usage: usageOf(message.usage),
    ...errorField(message.errorMessage),
  };
};

const parseLine = (line: string): unknown[] => {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
};

/**
 * Parses pi stdout as JSONL, retaining the last completed assistant
 * message and summing usage of all completed assistant messages.
 * Unparseable lines are skipped. `undefined` — when no completed
 * assistant message exists.
 */
const totalUsage = (messages: readonly PiAssistantMessage[]): PiAssistantMessage["usage"] =>
  messages.reduce(
    (total, message) => ({
      input: total.input + message.usage.input,
      output: total.output + message.usage.output,
    }),
    { input: 0, output: 0 },
  );

/**
 * Parses pi stdout as JSONL, retaining the last completed assistant
 * message and summing usage of all completed assistant messages.
 * Unparseable lines are skipped. `undefined` — when no completed
 * assistant message exists.
 */
export const parsePiJsonl = (stdout: string): PiAssistantMessage | undefined => {
  const messages = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap(parseLine)
    .map(toAssistantMessage)
    .filter((message): message is PiAssistantMessage => message !== undefined);
  const final = messages.at(-1);
  if (final === undefined) {
    return undefined;
  }
  const usage = totalUsage(messages);
  return {
    ...final,
    usage: { input: asTokenCount(usage.input), output: asTokenCount(usage.output) },
  };
};
