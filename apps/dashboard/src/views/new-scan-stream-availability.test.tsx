import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type { StreamOption } from "../api/types.js";
import { markAgwAuthFailed } from "../hooks/use-stream-memory.js";
import type { UrlState } from "../model/url-state.js";
import { makeDefaultUrlState } from "../test-utils/fixtures.js";
import { NewScanView } from "./new-scan-view.js";

const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: false, reason: 'stream "agw" requires AGW_API_KEY' },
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
    scan: vi.fn<DashboardApi["scan"]>(),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: "same",
      headNow: "same",
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
  }) as unknown as DashboardApi;

const renderNewScan = (api: DashboardApi, initial: Partial<UrlState> = {}) => {
  const Harness = () => {
    const [url, setUrlState] = useState<UrlState>({
      ...makeDefaultUrlState(),
      view: "new",
      ...initial,
    });
    return (
      <NewScanView
        api={api}
        url={url}
        setUrl={(patch) => setUrlState((prev) => ({ ...prev, ...patch }))}
      />
    );
  };
  render(<Harness />);
};

const fillPath = async (api: DashboardApi, value: string): Promise<void> => {
  fireEvent.change(screen.getByLabelText(/target directory/i), {
    target: { value },
  });
  await waitFor(() => expect(api.streams).toHaveBeenCalled());
};

describe("NewScanView stream availability", () => {
  afterEach(() => {
    try {
      globalThis.localStorage.clear();
    } catch {
      // No storage — defaults still work.
    }
  });

  it("disables unavailable streams with the reason, unchecked by default", async () => {
    renderNewScan(makeApi());
    const agw = await screen.findByRole("checkbox", { name: /AGW service/ });
    expect(agw).toHaveProperty("disabled", true);
    expect(agw).toHaveProperty("checked", false);
    expect(await screen.findByText(/AGW_API_KEY/)).toBeDefined();
  });

  it("falls back to available streams on a URL-requested unavailable stream without poisoning memory", async () => {
    renderNewScan(makeApi(), { streams: ["agw"] });
    await screen.findByRole("checkbox", { name: /AGW service/ });
    await waitFor(() =>
      expect(screen.getByText(/deselected: unavailable/)).toBeDefined(),
    );
    expect(
      screen.getByRole("checkbox", { name: /AGW service/ }),
    ).toHaveProperty("checked", false);
    // External streams stay opt-in: the fallback preselects only oss.
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: /OSS bundle/ }),
      ).toHaveProperty("checked", true),
    );
    expect(screen.getByRole("checkbox", { name: /pi secrets/ })).toHaveProperty(
      "checked",
      false,
    );
    expect(
      globalThis.localStorage.getItem("codescan.streams.selection.v1") ?? "",
    ).not.toContain("agw");
  });

  it("offers Local only and oss+Pi presets", async () => {
    const api = makeApi();
    renderNewScan(api, { streams: ["pi"] });
    await fillPath(api, "/repo/erp");
    fireEvent.click(await screen.findByRole("button", { name: /Local only/ }));
    await waitFor(() => expect(api.createScan).not.toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({ streams: ["oss"] }),
      ),
    );
  });

  it("shows will-run-without when part of the selection is blocked", async () => {
    const api = makeApi();
    renderNewScan(api, { streams: ["agw", "pi"] });
    await waitFor(() =>
      expect(screen.getByText(/will run without: agw/)).toBeDefined(),
    );
    expect(
      screen.getByRole("button", { name: /start scan/i }),
    ).not.toHaveProperty("disabled", true);
    await fillPath(api, "/repo/erp");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() =>
      expect(api.createScan).toHaveBeenCalledWith(
        expect.objectContaining({ streams: ["pi"] }),
      ),
    );
  });

  it("starts with available streams when the URL asked for an unavailable one", async () => {
    const api = makeApi();
    renderNewScan(api, { streams: ["agw"] });
    await screen.findByText(/deselected: unavailable/);
    await fillPath(api, "/repo/erp");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    await waitFor(() => expect(api.createScan).toHaveBeenCalled());
    const request = vi.mocked(api.createScan).mock.calls[0]?.[0];
    expect(request?.streams ?? []).not.toContain("agw");
    expect(request?.streams.length ?? 0).toBeGreaterThan(0);
  });

  it("re-corrects the selection after a re-check disables a stream", async () => {
    let piOk = true;
    const api = makeApi();
    vi.mocked(api.streams).mockImplementation(() =>
      Promise.resolve({
        options: OPTIONS.map((option) =>
          option.id === "pi" && !piOk
            ? {
                ...option,
                preflight: {
                  ok: false,
                  reason: "LLM_API_KEY is missing",
                },
              }
            : option,
        ),
      }),
    );
    renderNewScan(api, { streams: ["pi"] });
    const pi = await screen.findByRole("checkbox", { name: /pi secrets/ });
    await waitFor(() => expect(pi).toHaveProperty("checked", true));
    piOk = false;
    fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
    await waitFor(() =>
      expect(screen.getByText(/deselected: unavailable/)).toBeDefined(),
    );
    expect(screen.getByRole("checkbox", { name: /pi secrets/ })).toHaveProperty(
      "checked",
      false,
    );
  });

  it("names the failing scan in the AGW warning and keeps AGW off", async () => {
    markAgwAuthFailed({ scanId: "scan-9", at: 1_728_000_000 });
    renderNewScan(makeApi());
    const agw = await screen.findByRole("checkbox", { name: /AGW service/ });
    expect(agw).toHaveProperty("checked", false);
    expect(screen.getByText(/scan #scan-9/)).toBeDefined();
    expect(screen.queryByText(/last scan/)).toBeNull();
  });

  it("shortens a long scan id in the AGW warning", async () => {
    markAgwAuthFailed({
      scanId: "f6e42d5d-221a-49b4-8e31-ba5b44e69192",
      at: 1_728_000_000,
    });
    renderNewScan(makeApi());
    await screen.findByRole("checkbox", { name: /AGW service/ });
    expect(screen.getByText(/scan #f6e42d5d /)).toBeDefined();
    expect(screen.queryByText(/221a-49b4/)).toBeNull();
  });

  it("moves focus to the start error when it appears", async () => {
    const api = makeApi();
    vi.mocked(api.createScan).mockRejectedValue(
      new ApiError("preflight-failed", "required scan prerequisites", 422, {
        reason: "preflight-failed",
        issues: ['stream "agw" requires AGW_API_KEY'],
      }),
    );
    renderNewScan(api, { streams: ["pi"] });
    await fillPath(api, "/repo/erp");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });

  it("lists preflight issues on start failure with a re-check note", async () => {
    const api = makeApi();
    vi.mocked(api.createScan).mockRejectedValue(
      new ApiError("preflight-failed", "required scan prerequisites", 422, {
        reason: "preflight-failed",
        issues: ['stream "agw" requires AGW_API_KEY'],
      }),
    );
    renderNewScan(api, { streams: ["pi"] });
    await fillPath(api, "/repo/erp");
    fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
    expect(await screen.findByText(/AGW_API_KEY/)).toBeDefined();
    expect(screen.getByText(/Checks run again on Start/)).toBeDefined();
  });

  it("shows available without a credentials-deferred note when AGW is live", async () => {
    const okApi = () =>
      ({
        streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({
          options: [
            {
              id: "agw",
              label: "AGW service",
              kind: "detector",
              preflight: { ok: true, state: "ok", checkedAt: 1 },
            },
            {
              id: "pi",
              label: "pi",
              kind: "detector",
              preflight: { ok: true, state: "unknown", checkedAt: 1 },
            },
            {
              id: "oss",
              label: "oss",
              kind: "detector",
              tools: ["gitleaks", "fio"],
            },
          ],
        }),
        listScans: vi.fn().mockResolvedValue({ scans: [], total: 0 }),
        createScan: vi.fn().mockResolvedValue({ id: "s-new" }),
        scan: vi.fn(),
        drift: vi.fn().mockResolvedValue({
          headThen: "same",
          headNow: "same",
          filesAdded: 0,
          filesRemoved: 0,
          filesModified: 0,
        }),
      }) as unknown as DashboardApi;
    renderNewScan(okApi(), { streams: ["agw"] });
    expect(await screen.findByText(/available/)).toBeDefined();
    expect(
      screen.queryByText(/credentials are checked when the scan starts/),
    ).toBeNull();
  });

  it("keeps an unknown stream selectable with a warning", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: [
        {
          id: "agw",
          label: "AGW service",
          kind: "detector",
          preflight: {
            ok: true,
            state: "unknown",
            reason: "Could not reach the anonymization gateway",
            checkedAt: 1,
          },
        },
        { id: "pi", label: "pi secrets", kind: "detector" },
        { id: "oss", label: "OSS bundle", kind: "detector" },
      ],
    });
    renderNewScan(api, { streams: ["agw"] });
    const agw = await screen.findByRole("checkbox", { name: /AGW service/ });
    expect(agw).toHaveProperty("disabled", false);
    expect(
      await screen.findByText(/Could not reach the anonymization gateway/),
    ).toBeDefined();
  });

  it("shows the classifier gate status below pi", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: OPTIONS,
      gate: { state: "down", reason: "gate did not answer" },
    });
    renderNewScan(api);
    const note = await screen.findByText(
      /Optional classifier gate is not reachable/,
    );
    const pi = screen.getByRole("checkbox", { name: /pi secrets/ });
    const oss = screen.getByRole("checkbox", { name: /OSS bundle/ });
    // DOCUMENT_POSITION_FOLLOWING (4): the note comes after pi, before oss.
    expect(pi.compareDocumentPosition(note) & 4).toBe(4);
    expect(note.compareDocumentPosition(oss) & 4).toBe(4);
  });

  it("words a running classifier gate without naming a retired service", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: OPTIONS,
      gate: { state: "running", reason: "answering" },
    });
    renderNewScan(api);
    expect(await screen.findByText(/Classifier gate is running/)).toBeDefined();
    expect(screen.queryByText(/Kev/)).toBeNull();
  });

  it("words an unconfigured classifier gate as optional, not broken", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: OPTIONS,
      gate: { state: "off", reason: "not configured" },
    });
    renderNewScan(api);
    expect(
      await screen.findByText(
        /Optional classifier gate is off: not configured/,
      ),
    ).toBeDefined();
  });

  it("re-checks with a fresh request", async () => {
    const api = makeApi();
    renderNewScan(api);
    await screen.findByRole("checkbox", { name: /AGW service/ });
    fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
    await waitFor(() =>
      expect(vi.mocked(api.streams)).toHaveBeenCalledWith(true),
    );
  });

  it("blocks Start with an explanation when nothing is runnable", async () => {
    const api = makeApi();
    vi.mocked(api.streams).mockResolvedValue({
      options: OPTIONS.map((option) => ({
        ...option,
        preflight: { ok: false, reason: "unavailable" },
      })),
    });
    renderNewScan(api, { streams: ["agw"] });
    await screen.findByText(/deselected: unavailable/);
    expect(screen.getByRole("button", { name: /start scan/i })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByText(/No available streams selected/)).toBeDefined();
  });
});
