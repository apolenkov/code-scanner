import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../api/http-api/http-api.js";
import { nextDeadline } from "../../model/catalog-model/deadline.js";
import { makeScanSummary } from "../../test-utils/fixtures.js";
import { fillPath, getInput, makeApi, OPTIONS, renderNewScan } from "./new-scan-view.fixture.js";

const testCase1 = async (): Promise<void> => {
  renderNewScan(makeApi());
  expect(await screen.findByText("AGW service")).toBeDefined();
  expect(screen.getByText("pi secrets")).toBeDefined();
  expect(screen.queryByText("Laya classifier")).toBeNull();
  expect(screen.getByText("OSS bundle")).toBeDefined();
  expect(screen.queryByLabelText(/pi review mode/i)).toBeNull();
  expect(screen.queryByText(/judge findings with jev/i)).toBeNull();
};

const testCase2 = async (): Promise<void> => {
  const api = makeApi();
  const view = renderNewScan(api);
  await fillPath(api, "/repo/erp");
  fireEvent.click(await screen.findByRole("checkbox", { name: "pi secrets" }));
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(view.url().scan).not.toBeNull();
  });
  expect(view.url()).toMatchObject({
    path: null,
    streams: [],
    deadline: null,
  });
};

const testCase3 = async (): Promise<void> => {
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

  await waitFor(() => {
    expect(
      [...document.querySelectorAll<HTMLOptionElement>("datalist option")].map(
        (option) => option.value,
      ),
    ).toEqual(["/repo/newest", "/repo/older"]);
  });
  expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 });
  expect(input.getAttribute("list")).toBe("recent-targets");

  fireEvent.change(input, { target: { value: "/repo/older" } });
  expect(harness.url().path).toBe("/repo/older");
  expect(harness.navigation.at(-1)).toBe("replace");
};

const testCase4 = async (): Promise<void> => {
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
  expect(await screen.findByRole("checkbox", { name: "custom-dlp" })).toBeDefined();
  expect(api.streams).toHaveBeenCalledWith();
};

const testCase5 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api);

  await waitFor(() => {
    expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 });
  });
  expect(getInput(/target directory/i)).toBeDefined();
  expect(document.querySelector("datalist")).toBeNull();
};

const testCase6 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.listScans).mockRejectedValue(new Error("history unavailable"));
  renderNewScan(api, { streams: ["agw"] });

  await fillPath(api, "/repo/manual");
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));

  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith({
      targetDir: "/repo/manual",
      streams: ["agw"],
    });
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(api.listScans).toHaveBeenCalledWith({ limit: 8, offset: 0 });
  expect(document.querySelector("datalist option")).toBeNull();
};

const OPTIONS_WITHOUT_GITLEAKS = OPTIONS.map((option) =>
  option.id === "oss"
    ? { ...option, toolPreflight: { gitleaks: { ok: false }, fio: { ok: true } } }
    : option,
);

const testCase7 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api, { streams: ["oss"], path: "/repo/tools" });
  await screen.findByRole("checkbox", { name: "fio names" });
  await waitFor(() => {
    expect(getInput("gitleaks").checked).toBe(true);
  });
  vi.mocked(api.streams).mockResolvedValue({ options: OPTIONS_WITHOUT_GITLEAKS });
  fireEvent.click(screen.getByRole("button", { name: /re-check/i }));
  await waitFor(() => {
    expect(getInput("gitleaks").disabled).toBe(true);
  });
  expect(getInput("gitleaks").checked).toBe(false);
  expect(getInput("fio names").checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith({
      targetDir: "/repo/tools",
      streams: ["oss"],
      ossTools: ["fio"],
    });
  });
};

const testCase8 = async (): Promise<void> => {
  renderNewScan(makeApi(), { streams: ["oss"] });
  await screen.findByRole("checkbox", { name: "gitleaks" });
  await waitFor(() => {
    expect(getInput("gitleaks").checked).toBe(true);
  });
  expect(getInput("fio names").checked).toBe(true);
  fireEvent.click(getInput("fio names"));
  expect(getInput("fio names").checked).toBe(false);
};

const testCase9 = async (): Promise<void> => {
  const api = makeApi();
  const harness = renderNewScan(api, { streams: ["oss"] });
  await fillPath(api, "/repo/erp");
  await screen.findByRole("checkbox", { name: "OSS bundle" });
  await waitFor(() => {
    expect(getInput("fio names").checked).toBe(true);
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "fio names" }));
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith({
      targetDir: "/repo/erp",
      streams: ["oss"],
      ossTools: ["gitleaks"],
    });
  });
  await waitFor(() => {
    expect(harness.url().scan).toBe("s-new");
  });
  expect(harness.url().view).toBe("history");
};

const testCase10 = async (): Promise<void> => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-22T23:00:00"));
  const api = makeApi();
  renderNewScan(api);
  await fillPath(api, "/repo/erp");
  fireEvent.click(await screen.findByRole("checkbox", { name: "AGW service" }));
  fireEvent.change(screen.getByLabelText(/stop at/i), {
    target: { value: "07:00" },
  });
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  await waitFor(() => {
    expect(api.createScan).toHaveBeenCalledWith(
      expect.objectContaining({
        deadlineAt: nextDeadline("07:00", new Date()).toISOString(),
      }),
    );
  });
};

const testCase11 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api);
  await fillPath(api, "repo/erp");
  fireEvent.click(await screen.findByRole("checkbox", { name: "AGW service" }));
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  expect(await screen.findByText(/absolute path/i)).toBeDefined();
  expect(api.createScan).not.toHaveBeenCalled();
};

const testCase12 = async (): Promise<void> => {
  const api = makeApi();
  renderNewScan(api);
  await fillPath(api, "repo/erp");
  fireEvent.click(await screen.findByRole("checkbox", { name: "AGW service" }));
  fireEvent.submit(getInput(/target directory/i));
  const alert = await screen.findByRole("alert");
  const input = getInput(/target directory/i);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.getAttribute("aria-describedby")).toBe(alert.id);
  expect(document.activeElement).toBe(input);
  expect(api.createScan).not.toHaveBeenCalled();
};

const testCase13 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.createScan).mockRejectedValue(
    ApiError({
      code: "preflight-failed",
      message: "the target directory does not exist",
      status: 422,
      details: {
        field: "targetDir",
      },
    }),
  );
  renderNewScan(api, { streams: ["agw"] });
  await fillPath(api, "/repo/none");
  fireEvent.click(screen.getByRole("button", { name: /start scan/i }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/does not exist/);
  expect(getInput(/target directory/i).getAttribute("aria-describedby")).toBe(alert.id);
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

  it("lists detector streams without the deferred judge option", testCase1);

  it("drops the launch inputs from the URL once the scan exists", testCase2);

  it(
    "suggests unique recent targets in recency order and replaces the URL on selection",
    testCase3,
  );

  it("loads custom streams and tool availability without a target", testCase4);

  it("omits the recent-target datalist when history is empty", testCase5);

  it("keeps the path form usable when recent targets cannot be loaded", testCase6);

  it("submits only still-available OSS tools after Re-check", testCase7);
  it("keeps gitleaks and fio as separate oss choices", testCase8);

  it("posts the chosen streams and navigates to the new scan", testCase9);

  it("resolves the HH:MM deadline to an ISO timestamp", testCase10);

  it("rejects a relative target directory before posting", testCase11);

  it("ties the path error to the field, focuses it, and Enter submits the form", testCase12);

  it("shows a server error that names the field next to the path input", testCase13);
});
