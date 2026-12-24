// Tests for the findings table.
import type { FileVerdict, Finding } from "@codescan/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { FindingGroup } from "../model/model.js";
import { detectorStreamLabel, findingEngineLabel } from "./finding/finding-labels.js";
import { FindingsTable } from "./findings-table.js";

const finding: Finding = {
  id: "f1",
  paths: ["lib/z.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "Iv…ov [11]",
  confidence: "medium",
  detectorVersion: "t@1",
};

const findingWithEngines: Finding & { readonly engines?: readonly string[] } = {
  ...finding,
  detectors: ["oss", "custom-check"],
  engines: ["gitleaks", "fio"],
  ruleId: "corp-internal-domain",
};

const flaggedFile: FileVerdict = {
  path: "src/a.ts",
  verdict: "flagged",
  findingIds: ["f1"],
};

const getFindingRow = (): HTMLElement => {
  const row = screen.getByRole("table").querySelector<HTMLElement>("tbody tr");
  if (row === null) {
    throw new Error("Expected a finding table row");
  }
  return row;
};

afterEach(cleanup);

const keepsCustomStreamNames = (): void => {
  expect(detectorStreamLabel("custom-a")).toBe("Custom stream (custom-a)");
  expect(detectorStreamLabel("custom-b")).toBe("Custom stream (custom-b)");
};

const hidesIdColumn = (): void => {
  render(<FindingsTable groups={[{ key: "", items: [finding] }]} grouped={false} showId={false} />);
  expect(screen.queryByText("id")).toBeNull();
  expect(screen.queryByText("f1")).toBeNull();
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
  expect(screen.getByRole("columnheader", { name: "Masked Excerpt" })).toBeDefined();
  expect(
    screen.getByText("Findings and masked excerpts", {
      selector: "caption",
    }),
  ).toBeDefined();
};

const showsLabelsAndDetails = (): void => {
  render(<FindingsTable groups={[{ key: "", items: [findingWithEngines] }]} grouped={false} />);

  expect(screen.getAllByText("Person name")).toHaveLength(2);
  expect(screen.getAllByText("OSS")).toHaveLength(2);
  expect(screen.getAllByText("Custom stream (custom-check)")).toHaveLength(1);
  expect(screen.getAllByText("custom-check")).toHaveLength(2);
  expect(
    within(getFindingRow())
      .getAllByText("Gitleaks", { exact: true })
      .find((element) => element.closest("details") === null),
  ).toBeDefined();
  expect(
    within(getFindingRow())
      .getAllByText("FIO name matcher", { exact: true })
      .find((element) => element.closest("details") === null),
  ).toBeDefined();
  const details = screen.getByText("Details", { selector: "summary" });
  expect(details.getAttribute("aria-label")).toMatch(/lib\/z\.ts/);
  expect(details.tagName).toBe("SUMMARY");
  fireEvent.click(details);

  expect(screen.getByText("(person-name)", { selector: "code" })).toBeDefined();
  expect(screen.getByText("(gitleaks)", { selector: "code" })).toBeDefined();
  expect(screen.getByText("(fio)", { selector: "code" })).toBeDefined();
  expect(screen.getByText("corp-internal-domain", { selector: "code" })).toBeDefined();
  expect(screen.getAllByText("FIO name matcher")).toHaveLength(2);
  expect(screen.getByText(/masked excerpt, not the complete value/i)).toBeDefined();
};

const rendersUnknownEngineId = (): void => {
  // Engines arrive over the wire — a stale bundle can meet a new engine id.
  const exotic: Finding = {
    ...finding,
    engines: ["semgrep"] as unknown as NonNullable<Finding["engines"]>,
  };
  render(<FindingsTable groups={[{ key: "", items: [exotic] }]} grouped={false} />);
  expect(findingEngineLabel("semgrep")).toBe("semgrep");
  expect(within(getFindingRow()).getAllByText("semgrep").length).toBeGreaterThan(0);
};

const omitsEngineForLegacyFinding = (): void => {
  render(<FindingsTable groups={[{ key: "", items: [finding] }]} grouped={false} />);
  expect(within(getFindingRow()).queryByText("Engine unknown")).toBeNull();
  fireEvent.click(screen.getByText("Details", { selector: "summary" }));
  expect(screen.getByText("Unknown (not recorded)")).toBeDefined();
  expect(screen.queryByText("Gitleaks")).toBeNull();
};

const showsRevealHistoryUnavailable = (): void => {
  render(
    <FindingsTable
      groups={[{ key: "", items: [finding] }]}
      grouped={false}
      excerptMode="not-stored"
    />,
  );
  expect(
    screen.getByRole("columnheader", {
      name: "Excerpt Not Stored (--reveal)",
    }),
  ).toBeDefined();
  expect(screen.getByText("Not stored")).toBeDefined();
  expect(
    screen.getByText("Findings without stored excerpts (--reveal)", {
      selector: "caption",
    }),
  ).toBeDefined();
};

const labelsRevealedCaption = (): void => {
  render(
    <FindingsTable
      groups={[{ key: "", items: [finding] }]}
      grouped={false}
      excerptMode="revealed"
    />,
  );
  expect(
    screen.getByText("Findings and unmasked excerpts (--reveal)", {
      selector: "caption",
    }),
  ).toBeDefined();
};

const rendersCustomGroupHeader = (): void => {
  render(
    <FindingsTable
      groups={[{ key: "k1", items: [finding] }]}
      grouped={true}
      renderGroupHeader={(group: FindingGroup) => <span>header:{group.key}</span>}
    />,
  );
  expect(screen.getByText("header:k1")).toBeDefined();
};

const rendersFileGroupHeader = (): void => {
  render(
    <FindingsTable
      groups={[{ key: "src/a.ts", file: flaggedFile, items: [finding] }]}
      grouped={true}
    />,
  );
  const path = screen.getByText("src/a.ts");
  expect(path.classList.contains("break-all")).toBe(true);
  expect(path.parentElement?.classList.contains("flex-wrap")).toBe(true);
  expect(screen.getByText("flagged")).toBeDefined();
  expect(screen.getByText("1 finding")).toBeDefined();
};

const pluralizesFileGroupCount = (): void => {
  render(
    <FindingsTable
      groups={[{ key: "src/a.ts", file: flaggedFile, items: [finding, finding] }]}
      grouped={true}
    />,
  );
  expect(screen.getByText("2 findings")).toBeDefined();
};

describe("FindingsTable", () => {
  it("keeps custom stream names distinct", keepsCustomStreamNames);
  it("hides the id column when showId is false", hidesIdColumn);

  it("shows readable labels and keyboard-openable provenance details", showsLabelsAndDetails);

  it("renders an engine it has no label for by its raw id", rendersUnknownEngineId);

  it("does not infer an engine for a legacy OSS finding", omitsEngineForLegacyFinding);

  it("shows reveal history excerpts as unavailable", showsRevealHistoryUnavailable);

  it("labels revealed excerpts in the table caption", labelsRevealedCaption);

  it("renders custom group headers via renderGroupHeader", rendersCustomGroupHeader);

  it("renders a file group header with path, verdict and finding count", rendersFileGroupHeader);

  it("pluralizes the file group finding count", pluralizesFileGroupCount);
});
