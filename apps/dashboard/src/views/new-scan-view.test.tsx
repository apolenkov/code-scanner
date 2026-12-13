import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api/http-api.js";
import { nextDeadline } from "../model/deadline.js";
import { makeScanSummary } from "../test-utils/fixtures.js";
import {
  fillPath,
  getInput,
  makeApi,
  OPTIONS,
  renderNewScan,
} from "./new-scan-view.fixture.js";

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
});
