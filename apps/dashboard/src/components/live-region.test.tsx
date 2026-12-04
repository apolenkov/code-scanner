import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLiveText } from "./live-region.js";

interface Props {
  readonly candidate: string;
  readonly external: string;
}

describe("useLiveText", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("announces an external note at once, without waiting for a tick", () => {
    const { result, rerender } = renderHook(
      ({ candidate, external }: Props) =>
        useLiveText(candidate, false, external),
      { initialProps: { candidate: "10 of 100 files", external: "" } },
    );
    expect(result.current).toBe("10 of 100 files");
    rerender({ candidate: "10 of 100 files", external: "Copied" });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current).toBe("Copied");
  });

  it("does not bring a sticky note back once progress has moved on", () => {
    const { result, rerender } = renderHook(
      ({ candidate, external }: Props) =>
        useLiveText(candidate, false, external),
      { initialProps: { candidate: "10 of 100 files", external: "" } },
    );
    rerender({ candidate: "10 of 100 files", external: "Copied" });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current).toBe("Copied");
    // The note stays set by the parent; progress keeps changing underneath.
    for (let step = 1; step <= 3; step += 1) {
      rerender({
        candidate: `${10 + step * 10} of 100 files`,
        external: "Copied",
      });
      act(() => {
        vi.advanceTimersByTime(11_000);
      });
    }
    expect(result.current).toBe("40 of 100 files");
  });

  it("publishes the latest progress while candidates change every half second", () => {
    const { result, rerender } = renderHook(
      ({ candidate, external }: Props) =>
        useLiveText(candidate, false, external),
      {
        initialProps: { candidate: "0 of 100 files", external: "" },
        reactStrictMode: true,
      },
    );
    for (let done = 1; done <= 40; done += 1) {
      rerender({ candidate: `${done} of 100 files`, external: "" });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      if (done === 19) expect(result.current).toBe("0 of 100 files");
      if (done === 20) expect(result.current).toBe("20 of 100 files");
      if (done === 39) expect(result.current).toBe("20 of 100 files");
    }
    expect(result.current).toBe("40 of 100 files");
  });

  it("keeps a pending lane announcement when only progress changes before delivery", async () => {
    const { result, rerender } = renderHook(
      ({
        candidate,
        eventKey,
      }: {
        readonly candidate: string;
        readonly eventKey: string;
      }) => useLiveText(candidate, false, "", eventKey),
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
  });
});
