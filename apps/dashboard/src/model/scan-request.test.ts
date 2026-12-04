import { afterEach, describe, expect, it, vi } from "vitest";

import { deadlinePreview } from "./deadline.js";
import {
  availableOssTools,
  availableStreamIds,
  scanRequestFor,
  splitSelection,
  startHint,
} from "./scan-request.js";
import { parseUrlState } from "./url-state.js";

const form = {
  url: { ...parseUrlState("?path=/repo&streams=oss"), deadline: "07:00" },
  ossTools: ["gitleaks"],
  reveal: false,
  driftReady: true,
  drifted: false,
  driftAcknowledged: false,
};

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

  it("lists only available streams and tools", () => {
    expect(availableStreamIds(options)).toEqual(["pi", "oss"]);
    expect(availableOssTools(options[2])).toEqual(["fio"]);
  });

  it("splits a selection into runnable and blocked", () => {
    expect(splitSelection(["agw", "pi"], options)).toEqual({
      runnable: ["pi"],
      blocked: ["agw"],
    });
  });

  it("hints honestly about blocked streams", () => {
    expect(startHint(["pi"], options)).toBeUndefined();
    expect(startHint(["pi", "agw"], options)).toBe("will run without: agw");
    expect(startHint(["agw"], options)).toContain("No available streams");
  });
});
