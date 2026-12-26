import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { progressWords, useLiveText } from "./live-region.js";

interface Props {
  readonly candidate: string;
  readonly external: string;
}

const testCase1 = (): void => {
  const { result, rerender } = renderHook(
    ({ candidate, external }: Props) => useLiveText({ candidate, urgent: false, external }),
    { initialProps: { candidate: "10 of 100 files", external: "" } },
  );
  expect(result.current).toBe("10 of 100 files");
  rerender({ candidate: "10 of 100 files", external: "Copied" });
  act(() => {
    vi.advanceTimersByTime(0);
  });
  expect(result.current).toBe("Copied");
};

const testCase2 = (): void => {
  const { result, rerender } = renderHook(
    ({ candidate, external }: Props) => useLiveText({ candidate, urgent: false, external }),
    { initialProps: { candidate: "10 of 100 files", external: "" } },
  );
  rerender({ candidate: "10 of 100 files", external: "Copied" });
  act(() => {
    vi.advanceTimersByTime(0);
  });
  expect(result.current).toBe("Copied");
  // The note stays set by the parent; progress keeps changing underneath.
  [1, 2, 3].forEach((step) => {
    rerender({
      candidate: `${String(10 + step * 10)} of 100 files`,
      external: "Copied",
    });
    act(() => {
      vi.advanceTimersByTime(11_000);
    });
  });
  expect(result.current).toBe("40 of 100 files");
};

const testCase3 = (): void => {
  const { result, rerender } = renderHook(
    ({ candidate, external }: Props) => useLiveText({ candidate, urgent: false, external }),
    {
      initialProps: { candidate: "0 of 100 files", external: "" },
      reactStrictMode: true,
    },
  );
  const expectations: Readonly<Record<number, string>> = {
    19: "0 of 100 files",
    20: "20 of 100 files",
    39: "20 of 100 files",
  };
  Array.from({ length: 40 }, (_, index) => index + 1).forEach((done) => {
    rerender({ candidate: `${String(done)} of 100 files`, external: "" });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    const expected = expectations[done];
    if (expected !== undefined) expect(result.current).toBe(expected);
  });
  expect(result.current).toBe("40 of 100 files");
};

const testCase4 = async (): Promise<void> => {
  const { result, rerender } = renderHook(
    ({ candidate, eventKey }: { readonly candidate: string; readonly eventKey: string }) =>
      useLiveText({ candidate, urgent: false, external: "", eventKey }),
    {
      initialProps: {
        candidate: "10 of 100 files, running",
        eventKey: "agw:running",
      },
      reactStrictMode: true,
    },
  );
  rerender({
    candidate: "10 of 100 files, agw stalled",
    eventKey: "agw:stalled",
  });
  rerender({
    candidate: "11 of 100 files, agw stalled",
    eventKey: "agw:stalled",
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current).toBe("11 of 100 files, agw stalled");
};

describe("useLiveText", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("announces an external note at once, without waiting for a tick", testCase1);

  it("does not bring a sticky note back once progress has moved on", testCase2);

  it("publishes the latest progress while candidates change every half second", testCase3);

  it("keeps a pending lane announcement when only progress changes before delivery", testCase4);
});

it("announces a single file", () => {
  expect(progressWords(0, 1)).toBe("0 of 1 file, 0 percent");
});
