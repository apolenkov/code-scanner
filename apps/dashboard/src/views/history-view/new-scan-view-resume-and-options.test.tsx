import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { fillPath, getInput, makeApi, OPTIONS, renderNewScan } from "./new-scan-view.fixture.js";

const drifted = {
  headThen: "old",
  headNow: "new",
  filesAdded: 1,
  filesRemoved: 0,
  filesModified: 0,
};

const testCase1 = async (): Promise<void> => {
  const api = makeApi();
  const options = Promise.withResolvers<Awaited<ReturnType<DashboardApi["streams"]>>>();
  vi.mocked(api.streams).mockReturnValue(options.promise);
  vi.mocked(api.scan).mockResolvedValue(
    makeScanDetail({ targetDir: "/repo/original", streams: ["oss"] }),
  );
  renderNewScan(api, { resume: "s1" });
  const field = await screen.findByLabelText(/target directory/i);
  await waitFor(() => expect(getInput(/target directory/i).value).toBe("/repo/original"));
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
};

const testCase2 = async (): Promise<void> => {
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
  await waitFor(() => expect(getInput(/target directory/i).value).toBe("/repo/erp"));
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
};

const testCase3 = async (): Promise<void> => {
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
  await waitFor(() => expect(getInput(/target directory/i).value).toBe("/repo/erp"));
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
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.scan).mockResolvedValue(
    makeScanDetail({
      id: "s1",
      targetDir: "/repo/erp",
      streams: ["agw"],
      request: { streams: ["agw"] },
    }),
  );
  vi.mocked(api.drift).mockResolvedValue(drifted);
  renderNewScan(api, { resume: "s1" });
  await waitFor(() => expect(getInput(/target directory/i).value).toBe("/repo/erp"));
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
};

const testCase5 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api, { streams: ["agw"] });
  await fillPath(api, "/repo/erp");
  fireEvent.click(screen.getByLabelText(/reveal excerpts/i));
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() =>
    expect(api.createScan).toHaveBeenCalledWith(expect.objectContaining({ reveal: true })),
  );
};

const testCase6 = async (): Promise<void> => {
  renderNewScan(makeApi(), { streams: ["oss"] });
  await screen.findByText("AGW service");
  expect(screen.queryByLabelText(/pin status/i)).toBeNull();
};

const testCase7 = async (): Promise<void> => {
  renderNewScan(makeApi(), { streams: ["oss"] });
  fireEvent.click(await screen.findByRole("checkbox", { name: "pi secrets" }));
  const hint = await screen.findByLabelText(/pin status/i);
  expect(hint.textContent).toMatch(/modelRevision.*routeFingerprint/s);
  expect(hint.textContent).not.toMatch(/laya/i);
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

  it("keeps target edits when resumed OSS defaults arrive late", testCase1);
  it("prefills from the resumed scan and posts resumeFrom", testCase2);

  it("prefills the default tool set for a CLI-created oss scan", testCase3);

  it("requires explicit confirmation before resuming a drifted scan", testCase4);

  it("sends the reveal flag only when checked", testCase5);

  it("hides the pin hint until Pi is selected", testCase6);

  it("explains Pi pins once Pi is selected", testCase7);
});
