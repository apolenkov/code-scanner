import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ApiFileRow, StreamOption } from "../api/types.js";
import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import type { NavMode } from "../hooks/use-url-state.js";
import type { UrlState } from "../model/url-state.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeFinding,
  makeScanDetail,
} from "../test-utils/fixtures.js";
import { ScanDetailView } from "./scan-detail-view.js";

const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
];

const makeApi = (
  detail = makeScanDetail({ id: "s1" }),
  options: readonly StreamOption[] = OPTIONS,
) =>
  ({
    health: vi
      .fn<DashboardApi["health"]>()
      .mockResolvedValue({ ok: true, context: true }),
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(detail),
    findings: vi
      .fn<DashboardApi["findings"]>()
      .mockResolvedValue({ items: [makeFinding()], total: 1 }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({
      items: [makeApiFile({ path: "src/a.ts" })],
      total: 1,
    }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue(null),
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({ options }),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: "a91c3f",
      headNow: "a91c3f",
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
    addStream: vi
      .fn<DashboardApi["addStream"]>()
      .mockResolvedValue({ jobId: 7 }),
    stopScan: vi
      .fn<DashboardApi["stopScan"]>()
      .mockResolvedValue({ status: "stopping" }),
    exportReport: vi.fn<DashboardApi["exportReport"]>().mockResolvedValue({
      outDir: "/reports/export",
      files: ["index.html", "findings.json"],
    }),
  }) as unknown as DashboardApi;

/** Mirrors the app's URL-driven contract: `setUrl` updates the URL state
 * and the view re-renders from it, so dialog/panel state follows the URL
 * (browser Back included). The spy still records every patch. */
const DetailHarness = ({
  api,
  initialUrl,
  setUrl,
  openStream,
}: {
  readonly api: DashboardApi;
  readonly initialUrl: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly openStream?:
    ((scanId: string, handlers: StreamHandlers) => () => void) | undefined;
}) => {
  const [url, setUrlState] = useState(initialUrl);
  const apply = (patch: Partial<UrlState>, mode: NavMode): void => {
    setUrl(patch, mode);
    setUrlState((current) => ({ ...current, ...patch }));
  };
  return (
    <ScanDetailView
      api={api}
      scanId="s1"
      url={url}
      setUrl={apply}
      {...(openStream === undefined ? {} : { openStream })}
    />
  );
};

const renderDetail = (
  api: DashboardApi,
  url: Partial<UrlState> = {},
  openStream?: (scanId: string, handlers: StreamHandlers) => () => void,
) => {
  const setUrl = vi.fn();
  const { container } = render(
    <DetailHarness
      api={api}
      initialUrl={{ ...makeDefaultUrlState(), scan: "s1", ...url }}
      setUrl={setUrl}
      openStream={openStream}
    />,
  );
  return { setUrl, container };
};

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

  it("navigates to the prefilled new-scan form on resume", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        status: "stopped-deadline",
        stopReason: "deadline",
      }),
    );
    const { setUrl } = renderDetail(api);
    fireEvent.click(
      await screen.findByRole("button", { name: /resume scan/i }),
    );
    expect(setUrl).toHaveBeenCalledWith(
      { view: "new", resume: "s1", scan: null },
      "push",
    );
  });

  it("offers Resume — not a live panel — for an interrupted scan", async () => {
    const api = makeApi(
      makeScanDetail({ id: "s1", status: "running", interrupted: true }),
    );
    const { setUrl } = renderDetail(api);
    expect(await screen.findByText("Failed")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    expect(screen.queryByRole("button", { name: /stop scan/i })).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: /resume scan/i }),
    );
    expect(setUrl).toHaveBeenCalledWith(
      { view: "new", resume: "s1", scan: null },
      "push",
    );
  });

  it("refreshes to interrupted when the lease dies mid-view", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    vi.mocked(api.scan)
      .mockResolvedValueOnce(
        makeScanDetail({
          id: "s1",
          status: "running",
          activeJob: {
            done: 20,
            total: 100,
            perStream: {},
            phase: { name: "scan groups" },
            at: Date.parse("2026-09-24T10:00:00Z"),
          },
        }),
      )
      .mockResolvedValue(
        makeScanDetail({
          id: "s1",
          status: "running",
          interrupted: true,
          activeJob: null,
        }),
      );
    const streams: { handlers: StreamHandlers }[] = [];
    renderDetail(api, {}, (_scanId, handlers) => {
      streams.push({ handlers });
      return () => undefined;
    });
    // Plain fake timers: RTL's findBy* cannot drive vitest clocks, so each
    // async hop is flushed explicitly inside act instead of racing
    // shouldAdvanceTime's real-time ticking (the CI flake source).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByLabelText("live progress")).toBeDefined();
    act(() => {
      streams[0]?.handlers.onError();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Failed")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    expect(screen.queryByRole("button", { name: /stop scan/i })).toBeNull();
    expect(screen.getByRole("button", { name: /resume scan/i })).toBeDefined();
  });

  it("opens the add-stream dialog from the header", async () => {
    renderDetail(makeApi());
    fireEvent.click(await screen.findByRole("button", { name: /add stream/i }));
    expect(await screen.findByRole("dialog")).toBeDefined();
    expect(await screen.findByText("AGW service")).toBeDefined();
  });

  it("offers the missing gitleaks tool after an OSS FIO scan", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        streams: ["oss"],
        request: { streams: ["oss"], ossTools: ["fio"] },
        runs: [
          {
            runId: 1,
            kind: "scan",
            status: "completed",
            startedAt: 1,
          },
        ],
      }),
      [
        {
          id: "oss",
          label: "oss rules",
          kind: "detector",
          tools: ["gitleaks", "fio"],
          preflight: { ok: true },
        },
      ],
    );
    renderDetail(api, {}, () => () => undefined);
    fireEvent.click(await screen.findByRole("button", { name: /add stream/i }));
    fireEvent.click(await screen.findByRole("button", { name: /gitleaks/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /run gitleaks/i }),
    );
    await waitFor(() =>
      expect(api.addStream).toHaveBeenCalledWith("s1", {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      }),
    );
  });

  it("exports a completed scan and shows the saved directory", async () => {
    const api = makeApi();
    renderDetail(api);
    fireEvent.click(
      await screen.findByRole("button", { name: /export report/i }),
    );
    await waitFor(() => expect(api.exportReport).toHaveBeenCalledWith("s1"));
    expect(await screen.findByText("/reports/export")).toBeDefined();
  });

  it("opens the dialog straight at drift confirm for ?add=<stream>", async () => {
    renderDetail(makeApi(), { add: "agw" });
    expect(await screen.findByRole("dialog")).toBeDefined();
    expect(await screen.findByText(/matches the scan/i)).toBeDefined();
  });

  it("labels reveal scans as metadata-only", async () => {
    renderDetail(makeApi(makeScanDetail({ id: "s1", reveal: true })));
    expect(await screen.findByText(/metadata only/i)).toBeDefined();
  });

  it("shows live progress and reloads the detail when the stream ends", async () => {
    const detail = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 40, total: 100 },
    });
    const api = makeApi(detail);
    const handlers: { current: StreamHandlers | null } = { current: null };
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers.current = next;
      return () => undefined;
    };
    renderDetail(api, {}, openStream);
    expect(await screen.findByLabelText("live progress")).toBeDefined();
    // The live panel's DOM commits before the openStream passive effect runs,
    // so wait for the subscription, then deliver done inside act (CI flake).
    await waitFor(() => expect(handlers.current).not.toBeNull());
    act(() => {
      handlers.current?.onDone({
        status: "completed",
        at: Date.parse("2026-09-23T06:00:00.000Z"),
      });
    });
    await waitFor(() =>
      expect(vi.mocked(api.scan).mock.calls.length).toBeGreaterThanOrEqual(2),
    );
  });

  it("offers a single Stop in the live panel", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    const { container } = renderDetail(api, {}, () => () => undefined);
    await screen.findByLabelText("live progress");
    expect(screen.getAllByRole("button", { name: /stop scan/i })).toHaveLength(
      1,
    );
    const header = container.querySelector("header");
    expect(
      header === null
        ? null
        : within(header).queryByRole("button", { name: /stop scan/i }),
    ).toBeNull();
  });

  it("shows an error when the live panel's Stop request fails", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    vi.mocked(api.stopScan).mockRejectedValue(new Error("stop refused"));
    renderDetail(api, {}, () => () => undefined);
    const panel = await screen.findByLabelText("live progress");
    fireEvent.click(within(panel).getByRole("button", { name: /stop scan/i }));
    fireEvent.click(within(panel).getByRole("button", { name: "Stop" }));
    const alert = await within(panel).findByRole("alert");
    expect(alert.textContent).toContain("stop refused");
    // The button must not stay stuck in "stopping…".
    expect(within(panel).queryByText("Stopping…")).toBeNull();
  });

  it("collapses a rapid double confirm into one POST, then retries", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    let rejectStop: ((reason: Error) => void) | undefined;
    vi.mocked(api.stopScan).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectStop = reject;
        }),
    );
    renderDetail(api, {}, () => () => undefined);
    const panel = await screen.findByLabelText("live progress");

    // The inline confirm gates the POST: a second confirm click while the
    // first request is in flight must not reach a second POST.
    fireEvent.click(within(panel).getByRole("button", { name: /stop scan/i }));
    const confirmStop = within(panel).getByRole("button", {
      name: "Stop",
    });
    fireEvent.click(confirmStop);
    fireEvent.click(confirmStop);
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(1));

    // A failed stop announces once inside the panel and recovers.
    await act(async () => {
      rejectStop?.(new Error("stop refused"));
      await Promise.resolve();
    });
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain("stop refused");
    expect(within(panel).queryByText(/stopping/i)).toBeNull();

    // Retry from the same control issues a fresh POST on the same state.
    vi.mocked(api.stopScan).mockResolvedValue({ status: "stopping" });
    fireEvent.click(within(panel).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(2));
  });

  it("keeps a terminal scan observable and stoppable while add-stream is active", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        status: "stopped-deadline",
        stopReason: "deadline",
        activeJob: {
          done: 40,
          total: 100,
          perStream: { agw: { checked: 40, skipped: 0, errors: 0 } },
          phase: { name: "add-stream agw" },
          at: Date.parse("2026-09-23T07:10:00.000Z"),
        },
      }),
    );
    renderDetail(api, {}, () => () => undefined);
    expect(await screen.findByLabelText("live progress")).toBeDefined();
    expect(screen.getAllByRole("button", { name: /stop scan/i })).toHaveLength(
      1,
    );
  });

  it("announces clipboard feedback on a completed scan", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderDetail(makeApi(), { file: "src/a.ts" });
    expect(await screen.findByText("erp-monolith")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: /copy path:line/i }),
    );
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("src/a.ts"));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveProperty(
        "textContent",
        "Copied",
      ),
    );
  });

  it("announces clipboard failure on a completed scan", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderDetail(makeApi(), { file: "src/a.ts" });
    fireEvent.click(
      await screen.findByRole("button", { name: /copy path:line/i }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveProperty(
        "textContent",
        "Copy failed",
      ),
    );
  });
});
