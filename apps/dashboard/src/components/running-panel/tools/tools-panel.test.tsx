import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ApiFileRow } from "../../../api/types.js";
import { ToolsPanel } from "./tools-panel.js";

const testCase1 = (): void => {
  render(
    <ToolsPanel
      perStream={{
        oss: { checked: 26, skipped: 0, errors: 0 },
        agw: { checked: 0, skipped: 0, errors: 0 },
      }}
      selected={["agw", "oss"]}
      now={NOW}
      status="running"
      sinceAt={NOW - 10_000}
      totalFiles={26}
      liveTotal={25}
      mode="sse"
    />,
  );
  expect(screen.getByRole("heading", { name: "Tools" })).toBeDefined();
  const list = screen.getByRole("list", { name: "tool states" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(screen.getByText(/oss · done/)).toBeDefined();
  expect(screen.queryByText(/oss · running/)).toBeNull();
};

const errorRows: readonly ApiFileRow[] = [
  {
    path: "a.ts",
    sha256: "a".repeat(64),
    verdict: "error",
    errorCode: "agw-auth",
    streams: { agw: "error" },
  },
];

const testCase2 = (): void => {
  render(
    <ToolsPanel
      perStream={{
        oss: { checked: 26, skipped: 0, errors: 0 },
        pi: { checked: 1, skipped: 0, errors: 1 },
        agw: { checked: 0, skipped: 0, errors: 26 },
      }}
      selected={["oss", "pi", "agw"]}
      now={NOW}
      status="completed"
      sinceAt={NOW - 10_000}
      totalFiles={26}
      liveTotal={25}
      fileRows={errorRows}
      mode="poll"
    />,
  );
  const items = within(screen.getByRole("list", { name: "tool states" })).getAllByRole("listitem");
  const head = items.map((item) => item.textContent);
  expect(head[0]).toContain("Anonymization gateway");
  expect(head[2]).toContain("oss");
  expect(screen.getByRole("img", { name: /pi: 1 checked, 0 skipped, 1 error$/u })).toBeDefined();
  expect(screen.getByText(/may have been removed/)).toBeDefined();
  expect(screen.getByText(/live via poll/)).toBeDefined();
};

const testCase3 = (): void => {
  render(
    <ToolsPanel
      perStream={{ pi: { checked: 0, skipped: 0, errors: 0 } }}
      selected={["pi"]}
      now={NOW}
      status="running"
      sinceAt={NOW - 240_000}
      totalFiles={26}
      liveTotal={25}
      mode="sse"
    />,
  );
  expect(screen.getByText(/pi · stalled/)).toBeDefined();
  expect(screen.getByText(/no result for 4 min/)).toBeDefined();
};

const testCase4 = (): void => {
  render(
    <ToolsPanel
      perStream={{ oss: { checked: 1, skipped: 0, errors: 0 } }}
      selected={["oss"]}
      now={NOW}
      status="running"
      sinceAt={NOW - 10_000}
      totalFiles={26}
      liveTotal={25}
      mode="sse"
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
};

const testCase5 = (): void => {
  render(
    <ToolsPanel
      perStream={{ oss: { checked: 26, skipped: 0, errors: 0 } }}
      selected={["oss"]}
      ossTools={["gitleaks"]}
      now={NOW}
      status="completed"
      sinceAt={NOW - 10_000}
      totalFiles={26}
      mode="sse"
    />,
  );
  expect(screen.getByText(/gitleaks/)).toBeDefined();
  expect(screen.queryByText(/fio names/)).toBeNull();
};

const NOW = 1_000_000;

describe("ToolsPanel", () => {
  it("reads a finished oss as done while the scan still runs", testCase1);

  it("orders lanes AGW, Pi, oss and shows plain-word reasons", testCase2);

  it("marks a Pi that never moved as stalled with minutes", testCase3);

  it("renders no retry buttons, only a reserved slot", testCase4);

  it("hides oss subtools the scan did not select", testCase5);
});
