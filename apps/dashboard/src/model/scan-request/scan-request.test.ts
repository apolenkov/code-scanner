import { afterEach, describe, expect, it, vi } from "vitest";

import { deadlinePreview } from "../catalog-model/deadline.js";
import { parseUrlState } from "../tools-summary/url-state.js";
import {
  availableOssTools,
  availableStreamIds,
  scanRequestFor,
  splitSelection,
  startHint,
  submitDisabled,
} from "./scan-request.js";

const testCase1 = (): void => {
  expect(availableStreamIds(options)).toEqual(["pi", "oss"]);
  expect(availableOssTools(options[2])).toEqual(["fio"]);
};

const testCase2 = (): void => {
  expect(splitSelection(["agw", "pi"], options)).toEqual({
    runnable: ["pi"],
    blocked: ["agw"],
  });
};

const testCase3 = (): void => {
  expect(startHint(["pi"], options)).toBeUndefined();
  expect(startHint(["pi", "agw"], options)).toBe("will run without: agw");
  expect(startHint(["agw"], options)).toContain("No available streams");
};

const form = {
  url: { ...parseUrlState("?path=/repo&streams=oss"), deadline: "07:00" },
  ossTools: ["gitleaks"],
  reveal: false,
  driftReady: true,
  drifted: false,
  driftAcknowledged: false,
};

const options = [
  {
    id: "agw",
    label: "agw",
    kind: "detector" as const,
    preflight: { ok: false, reason: "no key" },
  },
  {
    id: "pi",
    label: "pi",
    kind: "detector" as const,
    preflight: { ok: true },
  },
  {
    id: "oss",
    label: "oss",
    kind: "detector" as const,
    tools: ["gitleaks", "fio"],
    preflight: { ok: true },
    toolPreflight: {
      gitleaks: { ok: false, reason: "no binary" },
      fio: { ok: true },
    },
  },
];

describe("scanRequestFor deadline", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves the deadline at submit time, matching the preview shown then", () => {
    vi.useFakeTimers();
    // Form opened before 07:00 (preview: today), submitted after it.
    vi.setSystemTime(new Date(2026, 8, 22, 6, 58));
    expect(deadlinePreview("07:00", new Date())?.label).toBe("today 07:00");
    vi.setSystemTime(new Date(2026, 8, 22, 7, 3));

    const request = scanRequestFor(form);

    const preview = deadlinePreview("07:00", new Date());
    expect(preview?.label).toBe("tomorrow 07:00");
    expect(request.deadlineAt).toBe(preview?.at.toISOString());
  });
});

describe("stream availability", () => {
  it("lists only available streams and tools", testCase1);

  it("splits a selection into runnable and blocked", testCase2);

  it("hints honestly about blocked streams", testCase3);
});

describe("submitDisabled", () => {
  const state = {
    busy: false,
    loading: false,
    resumeId: null,
    driftReady: true,
    driftError: undefined,
    drifted: false,
    acknowledged: false,
  };

  it("blocks while busy or loading, or when resume drift is unconfirmed", () => {
    expect(submitDisabled(state)).toBe(false);
    expect(submitDisabled({ ...state, busy: true })).toBe(true);
    expect(submitDisabled({ ...state, loading: true })).toBe(true);
    expect(submitDisabled({ ...state, resumeId: "s1" })).toBe(false);
    expect(submitDisabled({ ...state, resumeId: "s1", driftReady: false })).toBe(true);
    expect(submitDisabled({ ...state, resumeId: "s1", driftError: new Error("x") })).toBe(true);
    expect(submitDisabled({ ...state, resumeId: "s1", drifted: true })).toBe(true);
  });

  it("allows a resumed scan once drift is acknowledged", () => {
    const resumed = { ...state, resumeId: "s1", drifted: true, acknowledged: true };
    expect(submitDisabled(resumed)).toBe(false);
  });
});
