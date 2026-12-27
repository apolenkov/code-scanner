import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import type { StreamOption } from "../../api/types.js";
import { markAgwAuthFailed } from "../../hooks/scan-form/use-stream-memory.js";
import type { UrlState } from "../../model/url-state.js";
import { makeDefaultUrlState } from "../../test-utils/fixtures.js";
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
    listScans: vi.fn<DashboardApi["listScans"]>().mockResolvedValue({ scans: [], total: 0 }),
    createScan: vi.fn<DashboardApi["createScan"]>().mockResolvedValue({ id: "s-new" }),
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
        setUrl={(patch) => {
          setUrlState((prev) => ({ ...prev, ...patch }));
        }}
      />
    );
  };
  render(<Harness />);
};

const fillPath = async (api: DashboardApi, value: string): Promise<void> => {
  fireEvent.change(screen.getByLabelText(/target directory/i), {
    target: { value },
  });
  await waitFor(() => {
    expect(api.streams).toHaveBeenCalled();
  });
};

const testCase1 = async (): Promise<void> => {
  renderNewScan(makeApi());
  const agw = await screen.findByRole("checkbox", { name: /AGW service/ });
  expect(agw).toHaveProperty("disabled", true);
  expect(agw).toHaveProperty("checked", false);
  expect(await screen.findByText(/AGW_API_KEY/)).toBeDefined();
};

const testCase2 = async (): Promise<void> => {
  renderNewScan(makeApi(), { streams: ["agw"] });
  await screen.findByRole("checkbox", { name: /AGW service/ });
  await waitFor(() => {
    expect(screen.getByText(/deselected: unavailable/)).toBeDefined();
  });
  expect(screen.getByRole("checkbox", { name: /AGW service/ })).toHaveProperty("checked", false);
  // External streams stay opt-in: the fallback preselects only oss.
  await waitFor(() => {
    expect(screen.getByRole("checkbox", { name: /OSS bundle/ })).toHaveProperty("checked", true);
  });
  expect(screen.getByRole("checkbox", { name: /pi secrets/ })).toHaveProperty("checked", false);
  expect(globalThis.localStorage.getItem("codescan.streams.selection.v1") ?? "").not.toContain(
    "agw",
  );
};

const testCase3 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api, { streams: ["pi"] });
  await fillPath(api, "/repo/erp");
  fireEvent.click(await screen.findByRole("button", { name: /Local only/ }));
  await waitFor(() => {
    expect(api.createScan).not.toHaveBeenCalled();
  });
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith(expect.objectContaining({ streams: ["oss"] }));
  });
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api, { streams: ["agw", "pi"] });
  await waitFor(() => {
    expect(screen.getByText(/will run without: agw/)).toBeDefined();
  });
  expect(screen.getByRole("button", { name: /start scan/i })).not.toHaveProperty("disabled", true);
  await fillPath(api, "/repo/erp");
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith(expect.objectContaining({ streams: ["pi"] }));
  });
};

const testCase5 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api, { streams: ["agw"] });
  await screen.findByText(/deselected: unavailable/);
  await fillPath(api, "/repo/erp");
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalled();
  });
  const request = vi.mocked(api.createScan).mock.calls[0]?.[0];
  expect(request?.streams ?? []).not.toContain("agw");
  expect(request?.streams.length ?? 0).toBeGreaterThan(0);
};

const testCase6 = async (): Promise<void> => {
  const piOk = vi.fn(() => true);
  const api = makeApi();
  vi.mocked(api.streams).mockImplementation(() =>
    Promise.resolve({
      options: OPTIONS.map((option) =>
        option.id === "pi" && !piOk()
          ? { ...option, preflight: { ok: false, reason: "LLM_API_KEY is missing" } }
          : option,
      ),
    }),
  );
  renderNewScan(api, { streams: ["pi"] });
  const pi = await screen.findByRole("checkbox", { name: /pi secrets/ });
  await waitFor(() => {
    expect(pi).toHaveProperty("checked", true);
  });
  piOk.mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
  await waitFor(() => {
    expect(screen.getByText(/deselected: unavailable/)).toBeDefined();
  });
  expect(screen.getByRole("checkbox", { name: /pi secrets/ })).toHaveProperty("checked", false);
};

const testCase7 = async (): Promise<void> => {
  markAgwAuthFailed({ scanId: "scan-9", at: 1_728_000_000 });
  renderNewScan(makeApi());
  const agw = await screen.findByRole("checkbox", { name: /AGW service/ });
  expect(agw).toHaveProperty("checked", false);
  expect(screen.getByText(/scan #scan-9/)).toBeDefined();
  expect(screen.queryByText(/last scan/)).toBeNull();
};

const testCase8 = async (): Promise<void> => {
  markAgwAuthFailed({
    scanId: "f6e42d5d-221a-49b4-8e31-ba5b44e69192",
    at: 1_728_000_000,
  });
  renderNewScan(makeApi());
  await screen.findByRole("checkbox", { name: /AGW service/ });
  expect(screen.getByText(/scan #f6e42d5d /)).toBeDefined();
  expect(screen.queryByText(/221a-49b4/)).toBeNull();
};

const testCase9 = async (): Promise<void> => {
  const api = makeApi();
  const options = Promise.withResolvers<Awaited<ReturnType<DashboardApi["streams"]>>>();
  const started = Promise.withResolvers<Awaited<ReturnType<DashboardApi["createScan"]>>>();
  vi.mocked(api.streams).mockReturnValue(options.promise);
  vi.mocked(api.createScan).mockReturnValue(started.promise);
  renderNewScan(api, { streams: ["pi"], path: "/repo/erp" });
  await act(async () => {
    options.resolve({ options: OPTIONS });
    await options.promise;
  });
  const start = screen.getByRole("button", { name: /start scan/i });
  start.focus();
  fireEvent.click(start);
  expect(api.createScan).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
  const failure = ApiError({
    code: "preflight-failed",
    message: "required scan prerequisites",
    status: 422,
    details: { reason: "preflight-failed", issues: ['stream "agw" requires AGW_API_KEY'] },
  });
  await act(async () => {
    started.reject(failure);
    await expect(started.promise).rejects.toBe(failure);
  });
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("required scan prerequisites");
  expect(document.activeElement).toBe(alert);
};

const testCase10 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.createScan).mockRejectedValue(
    ApiError({
      code: "preflight-failed",
      message: "required scan prerequisites",
      status: 422,
      details: {
        reason: "preflight-failed",
        issues: ['stream "agw" requires AGW_API_KEY'],
      },
    }),
  );
  renderNewScan(api, { streams: ["pi"] });
  await fillPath(api, "/repo/erp");
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  expect(await screen.findByText(/AGW_API_KEY/)).toBeDefined();
  expect(await screen.findByText(/Checks run again on Start/)).toBeDefined();
};

const testCase11 = async (): Promise<void> => {
  renderNewScan(okApi(), { streams: ["agw"] });
  expect(await screen.findByText(/available/)).toBeDefined();
  expect(screen.queryByText(/credentials are checked when the scan starts/)).toBeNull();
};

const testCase12 = async (): Promise<void> => {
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
  expect(await screen.findByText(/Could not reach the anonymization gateway/)).toBeDefined();
};

const testCase13 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api);
  await screen.findByRole("checkbox", { name: /AGW service/ });
  fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
  await waitFor(() => {
    expect(vi.mocked(api.streams)).toHaveBeenCalledWith(true);
  });
};

const recheckKeepsFocus = async (): Promise<void> => {
  const api = makeApi();
  const fresh = Promise.withResolvers<Awaited<ReturnType<DashboardApi["streams"]>>>();
  vi.mocked(api.streams)
    .mockResolvedValueOnce({ options: OPTIONS })
    .mockReturnValueOnce(fresh.promise);
  renderNewScan(api);
  await screen.findByRole("checkbox", { name: /AGW service/ });
  const recheck = screen.getByRole("button", { name: /re-check/i });
  recheck.focus();
  fireEvent.click(recheck);
  expect(await screen.findByText(/Checking tools/)).toBeDefined();
  expect(document.activeElement).toBe(recheck);
  expect(recheck.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(recheck);
  expect(api.streams).toHaveBeenCalledTimes(2);
  await act(async () => {
    fresh.resolve({ options: OPTIONS });
    await fresh.promise;
  });
  expect(screen.getByRole("button", { name: /re-check/i })).toBe(recheck);
  expect(document.activeElement).toBe(recheck);
  expect(recheck.getAttribute("aria-disabled")).toBe("false");
};

const testCase14 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.streams).mockResolvedValue({
    options: OPTIONS.map((option) => ({
      ...option,
      preflight: { ok: false, reason: "unavailable" },
    })),
  });
  renderNewScan(api, { streams: ["agw"] });
  await screen.findByText(/deselected: unavailable/);
  expect(screen.getByRole("button", { name: /start scan/i })).toHaveProperty("disabled", true);
  expect(screen.getByText(/No available streams selected/)).toBeDefined();
};

const okApi = (): DashboardApi =>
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
        { id: "oss", label: "oss", kind: "detector", tools: ["gitleaks", "fio"] },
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

describe("NewScanView stream availability", () => {
  afterEach(() => {
    try {
      globalThis.localStorage.clear();
    } catch {
      // No storage — defaults still work.
    }
  });

  it("disables unavailable streams with the reason, unchecked by default", testCase1);

  it(
    "falls back to available streams on a URL-requested unavailable stream without poisoning memory",
    testCase2,
  );

  it("offers Local only and oss+Pi presets", testCase3);

  it("shows will-run-without when part of the selection is blocked", testCase4);

  it("starts with available streams when the URL asked for an unavailable one", testCase5);

  it("re-corrects the selection after a re-check disables a stream", testCase6);

  it("names the failing scan in the AGW warning and keeps AGW off", testCase7);

  it("shortens a long scan id in the AGW warning", testCase8);

  it("moves focus to the start error when it appears", testCase9);

  it("lists preflight issues on start failure with a re-check note", testCase10);

  it("shows available without a credentials-deferred note when AGW is live", testCase11);

  it("keeps an unknown stream selectable with a warning", testCase12);

  it("re-checks with a fresh request", testCase13);

  it("keeps keyboard focus on Re-check during and after a fresh request", recheckKeepsFocus);

  it("blocks Start with an explanation when nothing is runnable", testCase14);
});
