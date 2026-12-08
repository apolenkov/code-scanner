import type { FileVerdict, Finding } from "@codescan/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FileDrawer } from "./file-drawer.js";
import type { ViewerFile } from "./model.js";

const finding: Finding = {
  id: "f1",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "Iv…ov [11]",
  confidence: "medium",
  detectorVersion: "t@1",
};

const file: FileVerdict = {
  path: "src/a.ts",
  verdict: "flagged",
  findingIds: ["f1"],
};

afterEach(cleanup);

describe("FileDrawer", () => {
  it.each([
    {
      outcome: { verdict: "skipped", reason: "encoding" },
      label: "File encoding is not supported",
    },
    {
      outcome: { verdict: "skipped", reason: "size" },
      label: "File is too large",
    },
    {
      outcome: { verdict: "error", code: "file-read-failed" },
      label: "File could not be read",
    },
    {
      outcome: { verdict: "error", code: "oss-fio-timeout" },
      label: "The name check ran out of time on this file",
    },
    {
      outcome: { verdict: "error", code: "oss-fio-worker" },
      label: "The name check failed on this file",
    },
    {
      outcome: { verdict: "error", code: "oss-gitleaks-exit" },
      label: "Gitleaks could not check this file",
    },
    {
      outcome: { verdict: "error", code: "oss-tmp-inside-tree" },
      label: "The temporary directory is inside the scanned tree",
    },
    {
      outcome: { verdict: "error", code: "token=synthetic-secret" },
      label: "Unknown failure reason",
    },
  ] as const)(
    "explains $outcome.verdict without Pi: $label",
    ({ outcome, label }) => {
      const incomplete: ViewerFile = {
        path: file.path,
        findingIds: [],
        ...outcome,
      };
      render(
        <FileDrawer
          file={incomplete}
          findings={[]}
          excerptMode="masked"
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText(label)).toBeDefined();
      expect(screen.queryByText("token=synthetic-secret")).toBeNull();
    },
  );

  it("gives a long path its own mobile row with Pi status and close visible", () => {
    const path = `src/${"long-directory/".repeat(20)}file.ts`;
    render(
      <FileDrawer
        file={{ ...file, path, piStatus: "technical-skip" }}
        findings={[]}
        excerptMode="masked"
        onClose={vi.fn()}
      />,
    );

    const pathLabel = screen.getByText(path, { selector: "span" });
    expect
      .soft(pathLabel.parentElement?.classList.contains("flex-wrap"))
      .toBe(true);
    for (const token of ["min-w-0", "break-all", "max-sm:w-full"]) {
      expect.soft(pathLabel.classList.contains(token)).toBe(true);
    }
    expect(screen.getByText("flagged")).toBeDefined();
    expect(screen.getByText("Pi technical skip")).toBeDefined();
    expect(
      screen
        .getByRole("button", { name: "Close" })
        .classList.contains("shrink-0"),
    ).toBe(true);
  });

  it("renders the file path, verdict and the given findings", () => {
    render(
      <FileDrawer
        file={file}
        findings={[finding]}
        excerptMode="masked"
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("src/a.ts", { selector: "span" })).toBeDefined();
    expect(screen.getByText("flagged")).toBeDefined();
    expect(screen.getByText("Iv…ov [11]")).toBeDefined();
  });

  it("calls onClose from the named close button", () => {
    const onClose = vi.fn();
    render(
      <FileDrawer
        file={file}
        findings={[]}
        excerptMode="masked"
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("takes focus, closes on Escape and returns focus to its opener", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const onClose = vi.fn();
    const { unmount } = render(
      <FileDrawer
        file={file}
        findings={[]}
        excerptMode="masked"
        onClose={onClose}
      />,
    );
    const drawer = screen.getByRole("complementary");
    expect(document.activeElement).toBe(drawer);
    expect(scroll).toHaveBeenCalled();
    fireEvent.keyDown(drawer, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("keeps the original opener when the path changes while focus is inside", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    Element.prototype.scrollIntoView = vi.fn();
    const { rerender, unmount } = render(
      <FileDrawer
        file={file}
        findings={[]}
        excerptMode="masked"
        onClose={() => undefined}
      />,
    );
    const drawer = screen.getByRole("complementary");
    expect(document.activeElement).toBe(drawer);

    // A newly selected file re-runs the focus effect while the drawer still
    // holds focus; capturing that as the opener would lose the real trigger
    // and the focus restore on unmount would target a detached element.
    rerender(
      <FileDrawer
        file={{ ...file, path: "src/b.ts" }}
        findings={[]}
        excerptMode="masked"
        onClose={() => undefined}
      />,
    );
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
