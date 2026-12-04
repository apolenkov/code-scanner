import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  markAgwAuthFailed,
  readAgwAuthFailure,
} from "../hooks/use-stream-memory.js";
import { makeApiFile } from "../test-utils/fixtures.js";
import { ProblemSpots } from "./problem-spots.js";

const errorFile = (path: string, code = "agw-auth") =>
  makeApiFile({
    path,
    verdict: "error",
    errorCode: code,
    streams: { agw: "error" },
  });

describe("ProblemSpots", () => {
  afterEach(() => {
    try {
      globalThis.localStorage.clear();
    } catch {
      // No storage — the flag is best-effort.
    }
  });

  it("records the failing scan id and time, not a bare flag", () => {
    render(
      <ProblemSpots
        files={[errorFile("src/a.ts")]}
        totalFiles={1}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={vi.fn()}
      />,
    );
    expect(readAgwAuthFailure()).toEqual({
      scanId: "scan-9",
      at: 1_728_000_000,
    });
  });

  it("leaves no flag when the failures do not cover the scan", () => {
    render(
      <ProblemSpots
        files={[errorFile("src/a.ts"), errorFile("src/b.ts")]}
        totalFiles={26}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={vi.fn()}
      />,
    );
    expect(readAgwAuthFailure()).toBeUndefined();
  });

  it("clears a stale flag when a fresher scan shows no agw-auth", () => {
    markAgwAuthFailed({ scanId: "scan-7", at: 1_710_000_000 });
    render(
      <ProblemSpots
        files={[makeApiFile({ path: "src/b.ts" })]}
        totalFiles={1}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={vi.fn()}
      />,
    );
    expect(readAgwAuthFailure()).toBeUndefined();
  });

  it("collapses one stream plus one code into a single group", () => {
    const setUrl = vi.fn();
    render(
      <ProblemSpots
        files={[errorFile("src/a.ts"), errorFile("src/b.ts")]}
        totalFiles={26}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={setUrl}
        onShowErrors={vi.fn()}
      />,
    );
    expect(screen.getByText("Problem spots")).toBeDefined();
    expect(
      screen.getByText(/Anonymization gateway rejected the credentials/),
    ).toBeDefined();
    expect(screen.getByText(/2 of 26 files/)).toBeDefined();
    // One group headline; the two files hide inside one <details>.
    expect(screen.getAllByText(/2 of 26 files/)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));
    expect(setUrl).toHaveBeenCalledWith({ file: "src/a.ts" }, "push");
  });

  it("renders nothing without errors", () => {
    const { container } = render(
      <ProblemSpots
        files={[makeApiFile({ path: "src/b.ts" })]}
        totalFiles={1}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("words an unknown code with the safe fallback", () => {
    render(
      <ProblemSpots
        files={[errorFile("src/a.ts", "nope-not-real")]}
        totalFiles={1}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={vi.fn()}
      />,
    );
    expect(screen.getByText(/check failed \(nope-not-real\)/)).toBeDefined();
  });

  it("links to the failed files in the tree", () => {
    const onShowErrors = vi.fn();
    render(
      <ProblemSpots
        files={[errorFile("src/a.ts")]}
        totalFiles={1}
        scanId="scan-9"
        scannedAt={1_728_000_000}
        setUrl={vi.fn()}
        onShowErrors={onShowErrors}
      />,
    );
    fireEvent.click(
      screen.getByRole("link", { name: /show errors in the file tree/ }),
    );
    expect(onShowErrors).toHaveBeenCalledTimes(1);
  });
});
