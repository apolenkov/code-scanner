import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { makeScanDetail } from "../../test-utils/fixtures.js";
import { ModalFrame } from "../modal/modal-frame.js";
import { ScanHeader } from "./scan-header.js";

const testCase1 = (): void => {
  render(
    <ScanHeader
      scan={makeScanDetail({
        status: "running",
        counts: { findings: 0, flagged: 0, files: 10 },
        progress: { done: 10, total: 26 },
        coverage: {
          oss: { checked: 10, skipped: 0, errors: 0 },
          agw: { checked: 5, skipped: 0, errors: 0 },
        },
        activeJob: {
          done: 10,
          total: 26,
          perStream: {
            oss: { checked: 10, skipped: 0, errors: 0 },
            agw: { checked: 5, skipped: 0, errors: 0 },
          },
          phase: { name: "scan" },
          at: Date.now(),
        },
      })}
      onResume={() => undefined}
      onAddStream={() => undefined}
      onExport={() => undefined}
    />,
  );
  expect(screen.getByText(/5 of 26 settled/)).toBeDefined();
};

const testCase2 = (): void => {
  render(<Host />);
  const main = screen.getByRole("main");
  main.focus();
  const opener = screen.getByRole("button", { name: "Add stream" });
  expect(document.activeElement).toBe(main);

  // A pointer click in Safari need not focus a button before its handler.
  fireEvent.click(opener);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose stream" }));
  fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
};

const testCase3 = (): void => {
  render(
    <ScanHeader
      scan={makeScanDetail({ status: "running" })}
      onResume={() => undefined}
      onAddStream={() => undefined}
      onExport={() => undefined}
    />,
  );
  expect(screen.queryByRole("button", { name: /stop scan/i })).toBeNull();
};

const testCase4 = (): void => {
  render(
    <ScanHeader
      scan={makeScanDetail({
        status: "completed",
        counts: { findings: 0, flagged: 0, files: 26 },
        progress: { done: 26, total: 26 },
        coverage: { oss: { checked: 26, skipped: 0, errors: 0 } },
      })}
      onResume={() => undefined}
      onAddStream={() => undefined}
      onExport={() => undefined}
    />,
  );
  expect(screen.queryByText(/%/)).toBeNull();
  expect(screen.getAllByText(/Completed/)).toHaveLength(2);
};

const Host = () => {
  const [open, setOpen] = useState(false);
  return (
    <main tabIndex={-1}>
      <ScanHeader
        scan={makeScanDetail()}
        onResume={() => undefined}
        onAddStream={() => {
          setOpen(true);
        }}
        onExport={() => undefined}
      />
      {open && (
        <ModalFrame
          label="Add stream"
          onClose={() => {
            setOpen(false);
          }}
        >
          <button type="button">Choose stream</button>
        </ModalFrame>
      )}
    </main>
  );
};

describe("ScanHeader", () => {
  it.each([
    { staleFindings: 0, label: null },
    { staleFindings: 1, label: "1 stale finding excluded" },
    { staleFindings: 2, label: "2 stale findings excluded" },
  ])("agrees with $staleFindings excluded findings", ({ staleFindings, label }) => {
    render(
      <ScanHeader
        scan={makeScanDetail({ staleFindings })}
        onResume={() => undefined}
        onAddStream={() => undefined}
        onExport={() => undefined}
      />,
    );
    if (label === null) {
      expect(screen.queryByText(/stale findings? excluded/)).toBeNull();
    } else {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it("reads the live total for a running scan opened mid-scan", testCase1);

  it(
    "returns focus to Add stream after Escape when clicking without prior button focus",
    testCase2,
  );

  it("keeps stopping out of the header — the live panel owns Stop", testCase3);

  it("leaves the percent to the outcome line", testCase4);
});

it("withholds export while a remote tool retry owns the lease", () => {
  const scan = makeScanDetail({
    outcome: {
      kind: "running",
      label: "Running — gitleaks",
      glyph: "●",
      headline: "● Running — gitleaks",
    },
  });
  render(
    <ScanHeader
      scan={scan}
      onResume={() => undefined}
      onAddStream={() => undefined}
      onExport={() => undefined}
    />,
  );
  expect(screen.queryByRole("button", { name: "Export report" })).toBeNull();
});
