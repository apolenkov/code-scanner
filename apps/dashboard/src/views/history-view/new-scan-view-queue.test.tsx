import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import { fillPath, makeApi, renderNewScan } from "./new-scan-view.fixture.js";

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

const testCase1 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.fs).mockResolvedValue({
    path: "/home/op",
    parent: null,
    entries: [{ name: "erp", path: "/home/op/erp", isGit: true }],
  });
  const harness = renderNewScan(api);
  await screen.findByText("AGW service");
  fireEvent.click(screen.getByRole("button", { name: /browse/i }));
  expect(await screen.findByRole("dialog", { name: "Choose a folder" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Select folder" }));
  await waitFor(() => {
    expect(harness.url().path).toBe("/home/op");
  });
  expect(screen.queryByRole("dialog", { name: "Choose a folder" })).toBeNull();
};

const testCase2 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.createScan).mockRejectedValue(
    ApiError({
      code: "scan-already-running",
      message: "another scan is already running",
      status: 409,
    }),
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
  await waitFor(() => {
    expect(harness.url().scan).toBe("s-busy");
  });
};

const testCase3 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.cancelQueued)
    .mockRejectedValueOnce(new Error("cancel transport unavailable"))
    .mockResolvedValue(undefined);
  await startQueuedScan(api);
  const card = screen.getByText(/queued · position 2/i).closest("div[aria-live]");
  if (!(card instanceof HTMLElement)) throw new TypeError("expected queue card");
  fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("cancel transport unavailable");
  expect(alert.textContent).toMatch(/cancel again/i);
  expect(screen.getByText(/queued · position 2/i)).toBeDefined();
  fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
  await screen.findByRole("button", { name: /start scan/i });
  expect(api.cancelQueued).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  const harness = await startQueuedScan(api);
  const card = screen.getByText(/queued · position 2/i).closest("div");
  expect(card?.getAttribute("aria-live")).toBe("polite");
  expect(screen.queryByRole("button", { name: /start scan/i })).toBeNull();
  expect(harness.url().scan).toBeNull();
  await waitFor(() => {
    expect(api.queueTicket).toHaveBeenCalledWith("t1");
  });
};

const testCase5 = async (): Promise<void> => {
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
  await waitFor(() => {
    expect(harness.url().scan).toBe("s-late");
  });
};

const testCase6 = async (): Promise<void> => {
  const api = makeApi();
  const harness = await startQueuedScan(api, {
    state: "failed",
    error: { code: "target-gone", message: "target directory is gone" },
  });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/target directory is gone/);
  expect(await screen.findByRole("button", { name: /start scan/i })).toBeDefined();
  expect(harness.url().scan).toBeNull();
};

const testCase7 = async (): Promise<void> => {
  const api = makeApi();
  await startQueuedScan(api, { state: "cancelled" });
  expect(await screen.findByRole("button", { name: /start scan/i })).toBeDefined();
};

const testCase8 = async (): Promise<void> => {
  const api = makeApi();
  await startQueuedScan(api);
  const card = screen.getByText(/queued · position 2/i).closest("div[aria-live]");
  if (!(card instanceof HTMLElement)) {
    throw new TypeError("expected the queued card with a live region");
  }
  fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(api.cancelQueued).toHaveBeenCalledWith("t1");
  });
  expect(await screen.findByRole("button", { name: /start scan/i })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledTimes(2);
  });
  const first = vi.mocked(api.createScan).mock.calls[0]?.[0];
  const second = vi.mocked(api.createScan).mock.calls[1]?.[0];
  expect(second).toEqual(first);
};

describe("NewScanView queue", () => {
  it("announces a failed queue cancellation and keeps Cancel available for retry", testCase3);

  it("shows a queued card with a live region and stays on the form", testCase4);

  it("navigates to the scan once the ticket starts", testCase5);

  it("shows the ticket error and returns the form when the start fails", testCase6);

  it("returns the form when the ticket is cancelled elsewhere", testCase7);

  it("cancels without confirmation and undoes by re-posting", testCase8);
});

describe("NewScanView folder browser", () => {
  it("opens the browser and fills the target with the chosen folder", testCase1);
});

describe("NewScanView busy slot", () => {
  it("explains a busy run slot with a link to the active scan", testCase2);
});
