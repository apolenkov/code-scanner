import { vi } from "vitest";

import type { AgwConfig } from "./agw.client.js";

export const AGW_TEST_URL = "https://agw.example.invalid/v1";

export const config = (overrides: Partial<AgwConfig> = {}): AgwConfig => ({
  baseUrl: AGW_TEST_URL,
  apiKey: "test-key",
  userId: "test-user",
  deadlineMs: 10_000,
  pollIntervalMs: 1,
  maxPolls: 5,
  ...overrides,
});

export interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

export interface CallLog {
  readonly record: (url: Parameters<typeof fetch>[0] | URL, init?: RequestInit) => void;
  readonly calls: readonly RecordedCall[];
}

export const callLog = (): CallLog => {
  const recorder = vi.fn<(url: string, init: RequestInit) => void>();
  return {
    record: (url, init) => recorder(urlOf(url), init ?? {}),
    get calls(): readonly RecordedCall[] {
      return recorder.mock.calls.map(([url, init]) => ({ url, init }));
    },
  };
};

interface Step {
  readonly status: number;
  readonly body: unknown;
}

export const step = (status: number, body: unknown): Step => ({ status, body });

export const urlOf = (url: Parameters<typeof fetch>[0] | URL): string => {
  if (typeof url === "string") return url;
  if (url instanceof URL) return url.href;
  return url.url;
};

/** Fake fetch driven by a scenario: each call → a fresh Response from a step. */
export const scriptedFetch =
  (script: readonly Step[], log: CallLog = callLog()): typeof fetch =>
  (url: Parameters<typeof fetch>[0] | URL, init?: RequestInit) => {
    log.record(url, init);
    const next = script[log.calls.length - 1];
    if (next === undefined) {
      return Promise.reject(new Error("script exhausted"));
    }
    return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status }));
  };

export const SUBMIT_OK = step(202, {
  status: "CREATED",
  threadId: "t-1",
  taskId: "k-1",
});
export const POLL_COMPLETED = step(200, {
  status: "COMPLETED",
  anonymizedText: "Привет {{PERSON:1}}, код {{CODE:1}}",
  // scores:null + summary:[] + file:null — a valid COMPLETED (observed
  // production behavior), not malformed; the full cycle below covers it.
  detectedEntitiesSummary: [],
  scores: null,
  file: null,
});
export const MAPPING_OK = step(200, {
  text: [
    { original: "Иван Петров", placeholder: "{{PERSON:1}}", type: "PERSON" },
    { original: "x1y2", placeholder: "{{CODE:1}}", type: "CUSTOM" },
  ],
  file: null,
});
