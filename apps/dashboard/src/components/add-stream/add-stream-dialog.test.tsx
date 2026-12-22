import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import type { DriftInfo, StreamOption } from "../../api/types.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { AddStreamDialog } from "./add-stream-dialog.js";

const testCase1 = async (): Promise<void> => {
  const api = makeApi(DRIFTED);
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  // Drift warning appears; no mutation has happened yet.
  expect(await screen.findByText(/worktree drifted/i)).toBeDefined();
  expect(api.addStream).not.toHaveBeenCalled();
  // Explicit confirm: the operator presses "Run anyway".
  fireEvent.click(screen.getByRole("button", { name: /run anyway/i }));
  await waitFor(() => {
    expect(api.addStream).toHaveBeenCalledWith("s1", {
      detectorId: "agw",
      acknowledgeDrift: true,
    });
  });
};

const testCase2 = async (): Promise<void> => {
  const api = makeApi(DRIFTED);
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  expect(await screen.findByText(/a91c3f/)).toBeDefined();
  expect(screen.getByText(/d44e21/)).toBeDefined();
  expect(screen.getByText(/40 modified/)).toBeDefined();
};

const testCase3 = async (): Promise<void> => {
  const api = makeApi(CLEAN);
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  expect(await screen.findByText(/matches the scan/i)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /run agw service/i }));
  await waitFor(() => {
    expect(api.addStream).toHaveBeenCalledTimes(1);
  });
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi(CLEAN);
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  fireEvent.click(await screen.findByRole("button", { name: /run agw service/i }));
  // A clean preview must not blind the server-side drift check: the POST
  // carries no acknowledgeDrift, so a real drift still earns its warning.
  await waitFor(() => {
    expect(api.addStream).toHaveBeenCalledWith("s1", {
      detectorId: "agw",
    });
  });
};

const testCase5 = async (): Promise<void> => {
  const addStream = vi
    .fn<DashboardApi["addStream"]>()
    .mockRejectedValueOnce(
      ApiError({ code: "head-drift", message: "repository changed", status: 409 }),
    )
    .mockResolvedValueOnce({ jobId: 12 });
  const api = makeApi(CLEAN, addStream);
  vi.mocked(api.drift).mockResolvedValueOnce(CLEAN).mockResolvedValue(DRIFTED);
  const { onStarted, onClose } = renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  fireEvent.click(await screen.findByRole("button", { name: /run agw service/i }));
  await waitFor(() => {
    expect(addStream).toHaveBeenNthCalledWith(1, "s1", {
      detectorId: "agw",
    });
  });
  // The 409 re-opens the confirmation, now showing the real drift.
  expect(await screen.findByText(/worktree drifted/i)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /run anyway/i }));
  await waitFor(() => {
    expect(addStream).toHaveBeenNthCalledWith(2, "s1", {
      detectorId: "agw",
      acknowledgeDrift: true,
    });
  });
  expect(onStarted).toHaveBeenCalledWith(12);
  expect(onClose).toHaveBeenCalledTimes(1);
};

const testCase6 = async (): Promise<void> => {
  const api = makeApi({
    headThen: null,
    headNow: null,
    filesAdded: 0,
    filesRemoved: 0,
    filesModified: 0,
  });
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  expect(await screen.findByText(/worktree drifted/i)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /run anyway/i }));
  await waitFor(() => {
    expect(api.addStream).toHaveBeenCalledWith("s1", {
      detectorId: "agw",
      acknowledgeDrift: true,
    });
  });
};

const testCase7 = async (): Promise<void> => {
  const addStream = vi
    .fn<DashboardApi["addStream"]>()
    .mockRejectedValue(
      ApiError({ code: "stream-present", message: "already covered", status: 409 }),
    );
  const api = makeApi(CLEAN, addStream);
  renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  fireEvent.click(await screen.findByRole("button", { name: /run agw service/i }));
  expect(await screen.findByText(/already covered/)).toBeDefined();
  // The launch failed: the "starting …" line must not stay on screen.
  expect(screen.queryByText(/starting /)).toBeNull();
};

const testCase8 = async (): Promise<void> => {
  const addStream = vi
    .fn<DashboardApi["addStream"]>()
    .mockReturnValue(new Promise(() => undefined));
  const api = makeApi(CLEAN, addStream);
  const { onClose } = renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  fireEvent.click(await screen.findByRole("button", { name: /run agw service/i }));
  await waitFor(() => {
    expect(addStream).toHaveBeenCalledTimes(1);
  });
  const cancel = screen.getByRole("button", { name: /cancel/i });
  expect((cancel as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(cancel);
  expect(onClose).not.toHaveBeenCalled();
};

const testCase9 = async (): Promise<void> => {
  const api = makeApi(DRIFTED);
  const { onClose } = renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  await screen.findByText(/worktree drifted/i);
  fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(api.addStream).not.toHaveBeenCalled();
};

const testCase10 = (): void => {
  renderDialog(makeApi(DRIFTED));
  const card = screen.getByRole("heading", {
    name: /Add stream to/,
  }).parentElement;
  expect(card?.classList.contains("border-control")).toBe(true);
  expect(card?.classList.contains("shadow-lg")).toBe(true);
};

const testCase11 = async (): Promise<void> => {
  const addStream = vi.fn<DashboardApi["addStream"]>().mockRejectedValue(
    ApiError({
      code: "scan-already-running",
      message: "another scan is already running",
      status: 409,
    }),
  );
  const queue = vi.fn<DashboardApi["queue"]>().mockResolvedValue({
    items: [],
    active: { scanId: "s-busy", targetDir: "/repo/busy", repoName: "busy" },
  });
  const api = { ...makeApi(CLEAN, addStream), queue } as DashboardApi;
  const { onOpenScan } = renderDialog(api);
  fireEvent.click(screen.getByRole("button", { name: /AGW service/ }));
  fireEvent.click(await screen.findByRole("button", { name: /run agw service/i }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/Another scan is running\. Wait for it to finish or open it\./);
  fireEvent.click(within(alert).getByRole("link", { name: /open it/i }));
  expect(onOpenScan).toHaveBeenCalledWith("s-busy");
};

const MISSING: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
];

const DRIFTED: DriftInfo = {
  headThen: "a91c3f",
  headNow: "d44e21",
  filesAdded: 12,
  filesRemoved: 3,
  filesModified: 40,
};

const CLEAN: DriftInfo = {
  ...DRIFTED,
  headNow: "a91c3f",
  filesAdded: 0,
  filesRemoved: 0,
  filesModified: 0,
};

const makeApi = (drift: DriftInfo, addStream?: DashboardApi["addStream"]) =>
  ({
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue(drift),
    addStream: addStream ?? vi.fn<DashboardApi["addStream"]>().mockResolvedValue({ jobId: 11 }),
  }) as unknown as DashboardApi;

const renderDialog = (api: DashboardApi) => {
  const onClose = vi.fn();
  const onStarted = vi.fn();
  const onOpenScan = vi.fn();
  render(
    <AddStreamDialog
      scan={makeScanDetail({ id: "s1", streams: ["oss"] })}
      options={MISSING}
      api={api}
      onClose={onClose}
      onStarted={onStarted}
      onOpenScan={onOpenScan}
    />,
  );
  return { onClose, onStarted, onOpenScan };
};

describe("AddStreamDialog", () => {
  it("requires a second explicit action after the drift warning", testCase1);

  it("shows drift facts (heads and changed files) before confirm", testCase2);

  it("still asks once on a clean worktree, without drift drama", testCase3);

  it("does not acknowledge drift the operator never saw", testCase4);

  it("turns a post-preview drift into a second, explicit confirmation", testCase5);

  it("treats an unreadable HEAD as drift, like the server does", testCase6);

  it("reports API errors without closing", testCase7);

  it("disables Cancel while the launch request is in flight", testCase8);

  it("closes via cancel without any mutation", testCase9);
});

describe("AddStreamDialog frame", () => {
  it("separates the card from the page with a control border and a shadow", testCase10);
});

describe("AddStreamDialog busy slot", () => {
  it("explains a busy run slot with a link to the active scan", testCase11);
});
