import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { markAgwAuthFailed, readAgwAuthFailure } from "../../hooks/scan-form/use-stream-memory.js";
import { makeApiFile } from "../../test-utils/fixtures.js";
import { ProblemSpots } from "./problem-spots.js";

type SpotProps = ComponentProps<typeof ProblemSpots>;

const errorFile = (path: string, code = "agw-auth") =>
  makeApiFile({
    path,
    verdict: "error",
    errorCode: code,
    streams: { agw: "error" },
  });

interface RenderSpotsInput {
  readonly files: readonly ReturnType<typeof makeApiFile>[];
  readonly totalFiles: number;
  readonly scanId?: string;
  readonly scannedAt?: number;
  readonly setUrl?: SpotProps["setUrl"];
  readonly onShowErrors?: SpotProps["onShowErrors"];
}

const renderSpots = ({
  files,
  totalFiles,
  scanId = "scan-9",
  scannedAt = 1_728_000_000,
  setUrl = vi.fn<SpotProps["setUrl"]>(),
  onShowErrors = vi.fn<SpotProps["onShowErrors"]>(),
}: RenderSpotsInput) => {
  render(
    <ProblemSpots
      files={files}
      totalFiles={totalFiles}
      scanId={scanId}
      scannedAt={scannedAt}
      setUrl={setUrl}
      onShowErrors={onShowErrors}
    />,
  );
  return { setUrl, onShowErrors };
};

const testCase1 = (): void => {
  renderSpots({ files: [errorFile("src/a.ts")], totalFiles: 1 });
  expect(readAgwAuthFailure()).toEqual({
    scanId: "scan-9",
    at: 1_728_000_000,
  });
};

const testCase2 = (): void => {
  renderSpots({
    files: [errorFile("src/a.ts"), errorFile("src/b.ts")],
    totalFiles: 26,
  });
  expect(readAgwAuthFailure()).toBeUndefined();
};

const testCase3 = (): void => {
  markAgwAuthFailed({ scanId: "scan-7", at: 1_710_000_000 });
  renderSpots({
    files: [makeApiFile({ path: "src/b.ts" })],
    totalFiles: 1,
  });
  expect(readAgwAuthFailure()).toBeUndefined();
};

const testCase4 = (): void => {
  const { setUrl } = renderSpots({
    files: [errorFile("src/a.ts"), errorFile("src/b.ts")],
    totalFiles: 26,
  });
  expect(screen.getByText("Problem spots")).toBeDefined();
  expect(screen.getByText(/Anonymization gateway rejected the credentials/)).toBeDefined();
  expect(screen.getByText(/2 of 26 files/)).toBeDefined();
  // One group headline; the two files hide inside one <details>.
  expect(screen.getAllByText(/2 of 26 files/)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));
  expect(setUrl).toHaveBeenCalledWith({ file: "src/a.ts" }, "push");
};

const testCase5 = (): void => {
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
};

const testCase6 = (): void => {
  renderSpots({
    files: [errorFile("src/a.ts", "nope-not-real")],
    totalFiles: 1,
  });
  expect(screen.getByText(/check failed \(nope-not-real\)/)).toBeDefined();
};

const testCase7 = (): void => {
  const { onShowErrors } = renderSpots({
    files: [errorFile("src/a.ts")],
    totalFiles: 1,
  });
  fireEvent.click(screen.getByRole("link", { name: /show errors in the file tree/ }));
  expect(onShowErrors).toHaveBeenCalledTimes(1);
};

describe("ProblemSpots", () => {
  afterEach(() => {
    try {
      globalThis.localStorage.clear();
    } catch {
      // No storage — the flag is best-effort.
    }
  });

  it("records the failing scan id and time, not a bare flag", testCase1);

  it("leaves no flag when the failures do not cover the scan", testCase2);

  it("clears a stale flag when a fresher scan shows no agw-auth", testCase3);

  it("collapses one stream plus one code into a single group", testCase4);

  it("renders nothing without errors", testCase5);

  it("words an unknown code with the safe fallback", testCase6);

  it("links to the failed files in the tree", testCase7);
});

it("names the tool and opens a readable byte path by its original key", () => {
  const path = ".git/[bytes:7372632f636166e92e7473]";
  const setUrl = vi.fn<SpotProps["setUrl"]>();
  renderSpots({ files: [errorFile(path, "oss-gitleaks-staging")], totalFiles: 1, setUrl });
  expect(screen.getByText(/Gitleaks hit an internal error/u)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "src/caf\\xE9.ts" }));
  expect(setUrl).toHaveBeenCalledWith({ file: path }, "push");
});
