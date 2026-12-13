import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ApiFileRow } from "../api/types.js";
import { makeApiFile, makeScanDetail } from "../test-utils/fixtures.js";
import { makeApi, renderDetail } from "./scan-detail-view.fixture.js";

/** The live panel carries the only Stop control — reach it through the
 * panel subtree. */
const panelStopButton = async () => {
  const panel = await screen.findByLabelText("live progress");
  return within(panel).getByRole("button", { name: /stop scan/i });
};

describe("ScanDetailView", () => {
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("has one h1 while loading and after success", async () => {
    renderDetail(makeApi());
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await screen.findByText("erp-monolith")).toBeDefined();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("has one h1 when loading the scan fails", async () => {
    const api = makeApi();
    vi.mocked(api.scan).mockRejectedValue(new Error("scan unavailable"));
    renderDetail(api);
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "scan unavailable",
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("has one h1 when the scan is missing", async () => {
    const api = makeApi();
    vi.mocked(api.scan).mockResolvedValue(
      undefined as unknown as Awaited<ReturnType<DashboardApi["scan"]>>,
    );
    renderDetail(api);
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "scan not found",
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("backing out of the inline confirm leaves the scan running", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    renderDetail(api, {}, () => () => undefined);
    fireEvent.click(await panelStopButton());
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep running" }),
    );
    expect(api.stopScan).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: /stop scan/i }),
    ).toBeDefined();
  });

  it("renders the header and the catalog", async () => {
    renderDetail(makeApi());
    expect(await screen.findByText("erp-monolith")).toBeDefined();
    expect(screen.getByText("Completed")).toBeDefined();
    expect(await screen.findByText(/no coverage recorded/)).toBeDefined();
    // catalog rows appear once findings/files pages load
    const locations = await screen.findAllByText("a.ts");
    expect(locations.some((node) => node.tagName === "STRONG")).toBe(true);
  });

  it.each([true, false, undefined])(
    "shows a polite cache warning only for a true marker (%s)",
    async (marker) => {
      renderDetail(
        makeApi(
          makeScanDetail({
            id: "s1",
            ...(marker === undefined
              ? {}
              : { cachePermissionsWarning: marker }),
          }),
        ),
      );
      await screen.findByText("erp-monolith");
      const text =
        "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.";
      if (marker === true) {
        const notice = await screen.findByText(text);
        expect(notice.getAttribute("role")).toBe("status");
        expect(notice.getAttribute("aria-live")).toBe("polite");
      } else expect(screen.queryByText(text)).toBeNull();
    },
  );

  it("keeps the findings table in a closed block until a filter opens it", async () => {
    renderDetail(makeApi());
    const closed = (await screen.findByText("All findings (table)")).closest(
      "details",
    );
    expect(closed?.open).toBe(false);
    cleanup();
    renderDetail(makeApi(), { severity: "high" });
    const open = (await screen.findByText("All findings (table)")).closest(
      "details",
    );
    expect(open?.open).toBe(true);
  });

  it("places the file tree above the findings catalog", async () => {
    const { container } = renderDetail(makeApi());
    await screen.findByRole("tree", { name: "File tree" });
    const section = container.querySelector(
      'section[aria-label="scan detail"]',
    );
    if (section === null) throw new Error("scan detail not rendered");
    const order = [...section.querySelectorAll("section[aria-label]")].map(
      (node) => node.getAttribute("aria-label"),
    );
    expect(order).toContain("Files");
    expect(order).toContain("findings catalog");
    expect(order.indexOf("Files")).toBeLessThan(
      order.indexOf("findings catalog"),
    );
  });

  it("sends problem-spots overflow into the tree Errors filter", async () => {
    const api = makeApi();
    vi.mocked(api.files).mockResolvedValue({
      items: Array.from({ length: 51 }, (_, index) =>
        makeApiFile({
          path: `src/f${index}.ts`,
          verdict: "error",
          errorCode: "timeout",
          streams: { oss: "error" },
        }),
      ),
      total: 51,
    });
    renderDetail(api);
    fireEvent.click(
      await screen.findByRole("link", {
        name: /show errors in the file tree/,
      }),
    );
    expect(
      screen
        .getByRole("button", { name: "Errors" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("routes the tree search through the tq url parameter", async () => {
    const { setUrl } = renderDetail(makeApi());
    const search = await screen.findByRole("searchbox", {
      name: "Filter files",
    });
    fireEvent.change(search, { target: { value: "cli" } });
    expect(setUrl).toHaveBeenCalledWith({ tq: "cli" }, "replace");
  });

  it("allows long header words to wrap without shortening the scan identity or losing actions", async () => {
    const repoName = "synthetic-repository".repeat(12);
    const targetDir = `/synthetic/${"nested-directory/".repeat(12)}${repoName}`;
    const head = "a".repeat(64);
    const api = makeApi(
      makeScanDetail({ id: "s1", repoName, targetDir, head }),
    );
    renderDetail(api);
    await screen.findByText(targetDir);

    const heading = screen.getByRole("heading", { level: 1 });
    const header = heading.closest("header");
    if (header === null) throw new Error("scan header not rendered");
    expect(heading.textContent).toContain(repoName);
    expect(within(header).getByText(targetDir).textContent).toBe(targetDir);
    expect(within(header).getByText(head).textContent).toBe(head);
    expect(header.classList.contains("wrap-anywhere")).toBe(true);

    fireEvent.click(
      within(header).getByRole("button", { name: "Export report" }),
    );
    await waitFor(() => expect(api.exportReport).toHaveBeenCalledWith("s1"));
  });

  it("shows Pi coverage and per-file not-selected status separately", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        piCoverage: {
          mode: "triage",
          threshold: 0.3,
          eligible: 3,
          selected: 2,
          checked: 1,
          notSelected: 1,
          errors: 0,
          technicalSkipped: 1,
          calls: 1,
        },
        piProvenance: {
          providerId: "gateway",
          modelId: "model-a",
          modelRevision: "unknown",
          routeFingerprint: "route-fingerprint",
          detectorVersion: "pi@1",
          contractVersion: "pi-review-v1",
        },
      }),
    );
    vi.mocked(api.files).mockResolvedValue({
      items: [
        {
          ...makeApiFile({ path: "src/a.ts" }),
          piStatus: "not-selected",
          piReason: "pi-not-selected",
        },
      ],
      total: 1,
    });

    renderDetail(api, { group: "file" });

    const summary = await screen.findByRole("region", {
      name: "catalog summary",
    });
    expect(within(summary).getByText("Pi mode: triage")).toBeDefined();
    expect(within(summary).getByLabelText("Pi mode: triage")).toBeDefined();
    expect(within(summary).getByText("Not selected: 1")).toBeDefined();
    expect(within(summary).getByText("Pi calls: 1")).toBeDefined();
    expect(within(summary).getByLabelText("Pi model provenance")).toBeDefined();
    expect(screen.getByText("Pi not selected")).toBeDefined();
  });

  it("ignores a stored Laya assessment on an old run", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", streams: ["laya"] }));
    vi.mocked(api.files).mockResolvedValue({
      items: [
        {
          ...makeApiFile({ path: "src/a.ts" }),
          layaAssessment: { status: "error", code: "synthetic" },
        } as unknown as ApiFileRow,
      ],
      total: 1,
    });

    renderDetail(api);

    const summary = await screen.findByRole("region", {
      name: "catalog summary",
    });
    expect(within(summary).queryByLabelText("Laya pin status")).toBeNull();
  });

  it("does not label a failed added stream as consolidated", async () => {
    renderDetail(
      makeApi(
        makeScanDetail({
          streams: ["agw"],
          addedStreams: [{ detectorId: "pi", at: 110 }],
          runs: [
            {
              runId: 2,
              kind: "stream",
              detectorId: "pi",
              status: "failed",
              startedAt: 110,
              finishedAt: 120,
            },
          ],
        }),
      ),
    );
    expect(await screen.findByText("erp-monolith")).toBeDefined();
    expect(screen.queryByText(/consolidated/)).toBeNull();
  });
});
