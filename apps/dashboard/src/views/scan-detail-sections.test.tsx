import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeFinding,
  makeScanDetail,
} from "../test-utils/fixtures.js";
import { ScanDetailView } from "./scan-detail-view.js";

const makeApi = () =>
  ({
    health: vi
      .fn<DashboardApi["health"]>()
      .mockResolvedValue({ ok: true, context: true }),
    scan: vi
      .fn<DashboardApi["scan"]>()
      .mockResolvedValue(makeScanDetail({ id: "s1" })),
    findings: vi.fn<DashboardApi["findings"]>().mockResolvedValue({
      items: [makeFinding({ paths: ["src/a.ts"] })],
      total: 1,
    }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({
      items: [makeApiFile({ path: "src/a.ts" })],
      total: 1,
    }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue(null),
    streams: vi
      .fn<DashboardApi["streams"]>()
      .mockResolvedValue({ options: [] }),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: null,
      headNow: null,
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
    addStream: vi.fn<DashboardApi["addStream"]>(),
    exportReport: vi.fn<DashboardApi["exportReport"]>(),
  }) as unknown as DashboardApi;

describe("ScanDetailView file tree section", () => {
  it("shows the catalog next to the always-mounted tree", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScanDetailView
        api={makeApi()}
        scanId="s1"
        url={{ ...makeDefaultUrlState(), scan: "s1" }}
        setUrl={vi.fn()}
        openStream={() => () => undefined}
      />,
    );
    // The catalog renders in place, below the file tree section.
    const catalogRows = await screen.findAllByText("a.ts");
    expect(catalogRows.some((node) => node.tagName === "STRONG")).toBe(true);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("tree", { name: "File tree" })).toBeDefined();
    vi.restoreAllMocks();
  });
});

describe("ScanDetailView Problem spots", () => {
  it("shows error files with a link into the files table", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = makeApi();
    vi.mocked(api.files).mockResolvedValue({
      items: [
        makeApiFile({
          path: "src/broken.ts",
          verdict: "error",
          errorCode: "agw-unavailable",
          streams: { agw: "error" },
        }),
      ],
      total: 1,
    });
    const setUrl = vi.fn();
    render(
      <ScanDetailView
        api={api}
        scanId="s1"
        url={{ ...makeDefaultUrlState(), scan: "s1" }}
        setUrl={setUrl}
        openStream={() => () => undefined}
      />,
    );
    expect(await screen.findByText("Problem spots")).toBeDefined();
    expect(screen.getByText("agw-unavailable")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "src/broken.ts" }));
    expect(setUrl).toHaveBeenCalledWith({ file: "src/broken.ts" }, "push");
    vi.restoreAllMocks();
  });

  it("hides the section without file errors", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScanDetailView
        api={makeApi()}
        scanId="s1"
        url={{ ...makeDefaultUrlState(), scan: "s1" }}
        setUrl={vi.fn()}
        openStream={() => () => undefined}
      />,
    );
    const catalogRows = await screen.findAllByText("a.ts");
    expect(catalogRows.some((node) => node.tagName === "STRONG")).toBe(true);
    expect(screen.queryByText("Problem spots")).toBeNull();
    vi.restoreAllMocks();
  });
});
