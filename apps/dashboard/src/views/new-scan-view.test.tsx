import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type { StreamOption } from "../api/types.js";
import type { NavMode } from "../hooks/use-url-state.js";
import { nextDeadline } from "../model/deadline.js";
import type { UrlState } from "../model/url-state.js";
import {
  makeDefaultUrlState,
  makeScanDetail,
  makeScanSummary,
} from "../test-utils/fixtures.js";
import { NewScanView } from "./new-scan-view.js";

const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
  { id: "pi", label: "pi secrets", kind: "detector", preflight: { ok: true } },
  {
    id: "oss",
    label: "OSS bundle",
    kind: "detector",
    tools: ["gitleaks", "fio"],
    preflight: { ok: true },
  },
];

const makeApi = () =>
  ({
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({
      options: OPTIONS,
    }),
    listScans: vi
      .fn<DashboardApi["listScans"]>()
      .mockResolvedValue({ scans: [], total: 0 }),
    createScan: vi
      .fn<DashboardApi["createScan"]>()
      .mockResolvedValue({ id: "s-new" }),
    queueTicket: vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValue({ state: "queued", position: 1 }),
    cancelQueued: vi
      .fn<DashboardApi["cancelQueued"]>()
      .mockResolvedValue(undefined),
    queue: vi.fn<DashboardApi["queue"]>().mockResolvedValue({
      items: [],
      active: null,
    }),
    fs: vi.fn<DashboardApi["fs"]>().mockResolvedValue({
      path: "/home/op",
      parent: null,
      entries: [],
    }),
    scan: vi.fn<DashboardApi["scan"]>(),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: "same",
      headNow: "same",
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
  }) as unknown as DashboardApi;

/** Real UrlState behind the view so controlled inputs can round-trip. */
const renderNewScan = (api: DashboardApi, initial: Partial<UrlState> = {}) => {
  const navigation: NavMode[] = [];
  const Harness = () => {
    const [url, setUrlState] = useState<UrlState>({
      ...makeDefaultUrlState(),
      view: "new",
      ...initial,
    });
    const setUrl = useCallback((patch: Partial<UrlState>, mode: NavMode) => {
      navigation.push(mode);
      setUrlState((prev) => ({ ...prev, ...patch }));
    }, []);
    return (
      <>
        <output data-testid="url">{JSON.stringify(url)}</output>
        <NewScanView api={api} url={url} setUrl={setUrl} />
      </>
    );
  };
  render(<Harness />);
  return {
    url: () => JSON.parse(screen.getByTestId("url").textContent) as UrlState,
    navigation,
  };
};

/** Type a target path, then wait for the stream-options probe so a slow
 * runner never clicks Start scan mid-reload. */
const fillPath = async (api: DashboardApi, value: string): Promise<void> => {
  fireEvent.change(screen.getByLabelText(/target directory/i), {
    target: { value },
  });
  await waitFor(() => expect(api.streams).toHaveBeenCalled());
};

const getInput = (label: string | RegExp): HTMLInputElement => {
  const input =
    typeof label === "string"
      ? screen.getByRole("checkbox", { name: label })
      : screen.getByLabelText(label);
  if (!(input instanceof HTMLInputElement)) {
    throw new TypeError(`expected an input for label ${String(label)}`);
  }
  return input;
};

describe("NewScanView", () => {
  afterEach(() => {
    vi.useRealTimers();
    try {
      globalThis.localStorage.clear();
    } catch {
      // No storage in this runner — defaults fall back to available-only.
    }
  });

  it("lists detector streams without the deferred judge option", async () => {
    renderNewScan(makeApi());
    expect(await screen.findByText("AGW service")).toBeDefined();
    expect(screen.getByText("pi secrets")).toBeDefined();
    expect(screen.queryByText("Laya classifier")).toBeNull();
    expect(screen.getByText("OSS bundle")).toBeDefined();
    expect(screen.queryByLabelText(/pi review mode/i)).toBeNull();
    expect(screen.queryByText(/judge findings with jev/i)).toBeNull();
  });

  it("drops the launch inputs from the URL once the scan exists", async () => {
    const api = makeApi();
    const view = renderNewScan(api);
    await fillPath(api, "/repo/erp");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "pi secrets" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() => expect(view.url().scan).not.toBeNull());
    expect(view.url()).toMatchObject({
      path: null,
      streams: [],
      deadline: null,
    });
  });

  it("suggests unique recent targets in recency order and replaces the URL on selection", async () => {
    const api = makeApi();
    vi.mocked(api.listScans).mockResolvedValue({
      scans: [
        makeScanSummary({ id: "s1", targetDir: "/repo/newest" }),
        makeScanSummary({ id: "s2", targetDir: "/repo/newest" }),
        makeScanSummary({ id: "s3", targetDir: "/repo/older" }),
      ],
      total: 3,
    });
    const harness = renderNewScan(api);
    const input = getInput(/target directory/i);

    await waitFor(() =>
      expect(
        [
          ...document.querySelectorAll<HTMLOptionElement>("datalist option"),
        ].map((option) => option.value),
      ).toEqual(["/repo/newest", "/repo/older"]),
    );
    expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 });
    expect(input.getAttribute("list")).toBe("recent-targets");

    fireEvent.change(input, { target: { value: "/repo/older" } });
    expect(harness.url().path).toBe("/repo/older");
    expect(harness.navigation.at(-1)).toBe("replace");
  });

  it("loads custom streams and tool availability without a target", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: [
        ...OPTIONS,
        {
          id: "custom-dlp",
          label: "custom-dlp",
          kind: "detector",
          preflight: { ok: true },
        },
      ],
    });
    renderNewScan(api);
    await fillPath(api, "/repo/erp");
    expect(
      await screen.findByRole("checkbox", { name: "custom-dlp" }),
    ).toBeDefined();
    expect(api.streams).toHaveBeenCalledWith();
  });

  it("omits the recent-target datalist when history is empty", async () => {
    const api = makeApi();
    renderNewScan(api);

    await waitFor(() =>
      expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 }),
    );
    expect(getInput(/target directory/i)).toBeDefined();
    expect(document.querySelector("datalist")).toBeNull();
  });

  it("keeps the path form usable when recent targets cannot be loaded", async () => {
    const api = makeApi();
    vi.mocked(api.listScans).mockRejectedValue(
      new Error("history unavailable"),
    );
    renderNewScan(api, { streams: ["agw"] });

    await fillPath(api, "/repo/manual");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));

    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith({
        targetDir: "/repo/manual",
        streams: ["agw"],
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 });
    expect(document.querySelector("datalist option")).toBeNull();
  });

  it("submits only still-available OSS tools after Re-check", async () => {
    const api = makeApi();
    renderNewScan(api, { streams: ["oss"], path: "/repo/tools" });
    await screen.findByRole("checkbox", { name: "fio names" });
    await waitFor(() => expect(getInput("gitleaks").checked).toBe(true));
    vi.mocked(api.streams).mockResolvedValue({
      options: OPTIONS.map((option) =>
        option.id === "oss"
          ? {
              ...option,
              toolPreflight: { gitleaks: { ok: false }, fio: { ok: true } },
            }
          : option,
      ),
    });
    fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
    await waitFor(() => expect(getInput("gitleaks").disabled).toBe(true));
    expect(getInput("gitleaks").checked).toBe(false);
    expect(getInput("fio names").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith({
        targetDir: "/repo/tools",
        streams: ["oss"],
        ossTools: ["fio"],
      }),
    );
  });
  it("keeps gitleaks and fio as separate oss choices", async () => {
    renderNewScan(makeApi(), { streams: ["oss"] });
    await screen.findByRole("checkbox", { name: "gitleaks" });
    await waitFor(() => expect(getInput("gitleaks").checked).toBe(true));
    expect(getInput("fio names").checked).toBe(true);
    fireEvent.click(getInput("fio names"));
    expect(getInput("fio names").checked).toBe(false);
  });

  it("posts the chosen streams and navigates to the new scan", async () => {
    const api = makeApi();
    const harness = renderNewScan(api, { streams: ["oss"] });
    await fillPath(api, "/repo/erp");
    await screen.findByRole("checkbox", { name: "OSS bundle" });
    await waitFor(() => expect(getInput("fio names").checked).toBe(true));
    fireEvent.click(screen.getByRole("checkbox", { name: "fio names" }));
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith({
        targetDir: "/repo/erp",
        streams: ["oss"],
        ossTools: ["gitleaks"],
      }),
    );
    await waitFor(() => expect(harness.url().scan).toBe("s-new"));
    expect(harness.url().view).toBe("history");
  });

  it("resolves the HH:MM deadline to an ISO timestamp", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-22T23:00:00"));
    const api = makeApi();
    renderNewScan(api);
    await fillPath(api, "/repo/erp");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "AGW service" }),
    );
    fireEvent.change(screen.getByLabelText(/stop at/i), {
      target: { value: "07:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({
          deadlineAt: nextDeadline("07:00", new Date()).toISOString(),
        }),
      ),
    );
  });

  it("rejects a relative target directory before posting", async () => {
    const api = makeApi();
    renderNewScan(api);
    await fillPath(api, "repo/erp");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "AGW service" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    expect(await screen.findByText(/absolute path/i)).toBeDefined();
    expect(api.createScan).not.toHaveBeenCalled();
  });

  it("ties the path error to the field, focuses it, and Enter submits the form", async () => {
    const api = makeApi();
    renderNewScan(api);
    await fillPath(api, "repo/erp");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "AGW service" }),
    );
    fireEvent.submit(getInput(/target directory/i));
    const alert = await screen.findByRole("alert");
    const input = getInput(/target directory/i);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(input);
    expect(api.createScan).not.toHaveBeenCalled();
  });

  it("shows a server error that names the field next to the path input", async () => {
    const api = makeApi();
    vi.mocked(api.createScan).mockRejectedValue(
      new ApiError(
        "preflight-failed",
        "the target directory does not exist",
        422,
        {
          field: "targetDir",
        },
      ),
    );
    renderNewScan(api, { streams: ["agw"] });
    await fillPath(api, "/repo/none");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/does not exist/);
    expect(getInput(/target directory/i).getAttribute("aria-describedby")).toBe(
      alert.id,
    );
  });

  it("keeps target edits when resumed OSS defaults arrive late", async () => {
    const api = makeApi();
    const options =
      Promise.withResolvers<Awaited<ReturnType<DashboardApi["streams"]>>>();
    vi.mocked(api.streams).mockReturnValue(options.promise);
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({ targetDir: "/repo/original", streams: ["oss"] }),
    );
    renderNewScan(api, { resume: "s1" });
    const field = await screen.findByLabelText(/target directory/i);
    await waitFor(() =>
      expect(getInput(/target directory/i).value).toBe("/repo/original"),
    );
    fireEvent.change(field, { target: { value: "/repo/edited" } });
    await act(async () => {
      options.resolve({ options: OPTIONS });
      await options.promise;
    });
    expect(getInput(/target directory/i).value).toBe("/repo/edited");
    expect(getInput("gitleaks").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({
          targetDir: "/repo/edited",
          streams: ["oss"],
          ossTools: ["gitleaks", "fio"],
          resumeFrom: "s1",
        }),
      ),
    );
  });
  it("prefills from the resumed scan and posts resumeFrom", async () => {
    const api = makeApi();
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({
        id: "s1",
        targetDir: "/repo/erp",
        streams: ["oss"],
        request: { streams: ["oss"], ossTools: ["gitleaks"] },
      }),
    );
    const harness = renderNewScan(api, { view: "new", resume: "s1" });
    await waitFor(() =>
      expect(getInput(/target directory/i).value).toBe("/repo/erp"),
    );
    await waitFor(() => expect(getInput("OSS bundle").checked).toBe(true));
    expect(getInput("gitleaks").checked).toBe(true);
    expect(getInput("fio names").checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({
          targetDir: "/repo/erp",
          streams: ["oss"],
          ossTools: ["gitleaks"],
          resumeFrom: "s1",
        }),
      ),
    );
    expect(harness.url().scan).toBe("s-new");
  });

  it("prefills the default tool set for a CLI-created oss scan", async () => {
    const api = makeApi();
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({
        id: "s1",
        targetDir: "/repo/erp",
        streams: ["oss"],
        // CLI `scan --streams oss` stores no explicit ossTools — the
        // backend ran its default (all tools).
        request: { streams: ["oss"] },
      }),
    );
    renderNewScan(api, { view: "new", resume: "s1" });
    await waitFor(() =>
      expect(getInput(/target directory/i).value).toBe("/repo/erp"),
    );
    await waitFor(() => expect(getInput("OSS bundle").checked).toBe(true));
    expect(getInput("gitleaks").checked).toBe(true);
    expect(getInput("fio names").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({
          streams: ["oss"],
          ossTools: ["gitleaks", "fio"],
          resumeFrom: "s1",
        }),
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("requires explicit confirmation before resuming a drifted scan", async () => {
    const api = makeApi();
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({
        id: "s1",
        targetDir: "/repo/erp",
        streams: ["agw"],
        request: { streams: ["agw"] },
      }),
    );
    vi.mocked(api.drift).mockResolvedValue({
      headThen: "old",
      headNow: "new",
      filesAdded: 1,
      filesRemoved: 0,
      filesModified: 0,
    });
    renderNewScan(api, { resume: "s1" });
    await waitFor(() =>
      expect(getInput(/target directory/i).value).toBe("/repo/erp"),
    );
    expect(await screen.findByText(/repository changed/i)).toBeDefined();
    const start = screen.getByRole("button", { name: /start scan/i });
    expect(start).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByLabelText(/confirm.*changed/i));
    fireEvent.click(start);
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({
          resumeFrom: "s1",
          acknowledgeDrift: true,
        }),
      ),
    );
  });

  it("sends the reveal flag only when checked", async () => {
    const api = makeApi();
    renderNewScan(api, { streams: ["agw"] });
    await fillPath(api, "/repo/erp");
    fireEvent.click(screen.getByLabelText(/reveal excerpts/i));
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({ reveal: true }),
      ),
    );
  });

  it("hides the pin hint until Pi is selected", async () => {
    renderNewScan(makeApi(), { streams: ["oss"] });
    await screen.findByText("AGW service");
    expect(screen.queryByLabelText(/pin status/i)).toBeNull();
  });

  it("explains Pi pins once Pi is selected", async () => {
    renderNewScan(makeApi(), { streams: ["oss"] });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "pi secrets" }),
    );
    const hint = await screen.findByLabelText(/pin status/i);
    expect(hint.textContent).toMatch(/modelRevision.*routeFingerprint/s);
    expect(hint.textContent).not.toMatch(/laya/i);
  });
});

describe("NewScanView queue", () => {
  const startQueuedScan = async (
    api: DashboardApi,
    ticket: unknown = { state: "queued", position: 2 },
  ) => {
    vi.mocked(api.createScan).mockResolvedValue({
      ticketId: "t1",
      queued: true,
      position: 2,
    });
    vi.mocked(api.queueTicket).mockResolvedValue(
      ticket as Awaited<ReturnType<DashboardApi["queueTicket"]>>,
    );
    const harness = renderNewScan(api, { streams: ["agw"] });
    await fillPath(api, "/repo/erp");
    await screen.findByRole("checkbox", { name: "AGW service" });
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await screen.findByText(/queued · position 2/i);
    return harness;
  };

  it("announces a failed queue cancellation and keeps Cancel available for retry", async () => {
    const api = makeApi();
    vi.mocked(api.cancelQueued)
      .mockRejectedValueOnce(new Error("cancel transport unavailable"))
      .mockResolvedValue(undefined);
    await startQueuedScan(api);
    const card = screen
      .getByText(/queued · position 2/i)
      .closest("div[aria-live]");
    if (!(card instanceof HTMLElement))
      throw new TypeError("expected queue card");
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("cancel transport unavailable");
    expect(alert.textContent).toMatch(/cancel again/i);
    expect(screen.getByText(/queued · position 2/i)).toBeDefined();
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await screen.findByRole("button", { name: /start scan/i });
    expect(api.cancelQueued).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows a queued card with a live region and stays on the form", async () => {
    const api = makeApi();
    const harness = await startQueuedScan(api);
    const card = screen.getByText(/queued · position 2/i).closest("div");
    expect(card?.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByRole("button", { name: /start scan/i })).toBeNull();
    expect(harness.url().scan).toBeNull();
    await waitFor(() => expect(api.queueTicket).toHaveBeenCalledWith("t1"));
  });

  it("navigates to the scan once the ticket starts", async () => {
    const api = makeApi();
    vi.mocked(api.createScan).mockResolvedValue({
      ticketId: "t1",
      queued: true,
      position: 1,
    });
    vi.mocked(api.queueTicket).mockResolvedValue({
      state: "started",
      scanId: "s-late",
    });
    const harness = renderNewScan(api, { streams: ["agw"] });
    await fillPath(api, "/repo/erp");
    await screen.findByRole("checkbox", { name: "AGW service" });
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() => expect(harness.url().scan).toBe("s-late"));
  });

  it("shows the ticket error and returns the form when the start fails", async () => {
    const api = makeApi();
    const harness = await startQueuedScan(api, {
      state: "failed",
      error: { code: "target-gone", message: "target directory is gone" },
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/target directory is gone/);
    expect(
      await screen.findByRole("button", { name: /start scan/i }),
    ).toBeDefined();
    expect(harness.url().scan).toBeNull();
  });

  it("returns the form when the ticket is cancelled elsewhere", async () => {
    const api = makeApi();
    await startQueuedScan(api, { state: "cancelled" });
    expect(
      await screen.findByRole("button", { name: /start scan/i }),
    ).toBeDefined();
  });

  it("cancels without confirmation and undoes by re-posting", async () => {
    const api = makeApi();
    await startQueuedScan(api);
    const card = screen
      .getByText(/queued · position 2/i)
      .closest("div[aria-live]");
    if (!(card instanceof HTMLElement)) {
      throw new TypeError("expected the queued card with a live region");
    }
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.cancelQueued).toHaveBeenCalledWith("t1"));
    expect(
      await screen.findByRole("button", { name: /start scan/i }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.createScan).toHaveBeenCalledTimes(2));
    const first = vi.mocked(api.createScan).mock.calls[0]?.[0];
    const second = vi.mocked(api.createScan).mock.calls[1]?.[0];
    expect(second).toEqual(first);
  });
});

describe("NewScanView folder browser", () => {
  it("opens the browser and fills the target with the chosen folder", async () => {
    const api = makeApi();
    vi.mocked(api.fs).mockResolvedValue({
      path: "/home/op",
      parent: null,
      entries: [{ name: "erp", path: "/home/op/erp", isGit: true }],
    });
    const harness = renderNewScan(api);
    await screen.findByText("AGW service");
    fireEvent.click(screen.getByRole("button", { name: /browse/i }));
    expect(
      await screen.findByRole("dialog", { name: "Choose a folder" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Select folder" }));
    await waitFor(() => expect(harness.url().path).toBe("/home/op"));
    expect(
      screen.queryByRole("dialog", { name: "Choose a folder" }),
    ).toBeNull();
  });
});

describe("NewScanView busy slot", () => {
  it("explains a busy run slot with a link to the active scan", async () => {
    const api = makeApi();
    vi.mocked(api.createScan).mockRejectedValue(
      new ApiError(
        "scan-already-running",
        "another scan is already running",
        409,
      ),
    );
    vi.mocked(api.queue).mockResolvedValue({
      items: [],
      active: { scanId: "s-busy", targetDir: "/repo/busy", repoName: "busy" },
    });
    const harness = renderNewScan(api, { streams: ["agw"] });
    await fillPath(api, "/repo/erp");
    await screen.findByRole("checkbox", { name: "AGW service" });
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Another scan is running/);
    const link = await within(alert).findByRole("link", { name: /open it/i });
    fireEvent.click(link);
    await waitFor(() => expect(harness.url().scan).toBe("s-busy"));
  });
});
