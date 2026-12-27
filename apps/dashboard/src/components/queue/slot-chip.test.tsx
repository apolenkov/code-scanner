import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  created,
  FakeSource,
  lastSource,
  progress,
  queueApi,
  renderChip,
  snapshot,
} from "./slot-chip.fixture.js";
import { SlotChip } from "./slot-chip.js";
const testCase1 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.textContent).toBe("● sample-app · 2 queued");
  expect(link.getAttribute("href")).toBe("?scan=s1");
  await waitFor(() => {
    expect(created.mock.calls).toHaveLength(1);
  });
  const source = lastSource();
  expect(source.url).toBe("/api/scans/s1/progress");
  source.emit("progress", progress);
  expect(await screen.findByText(/43%/)).toBeDefined();
  expect(link.textContent).toBe("● sample-app 43% · 2 queued");
  expect(link.getAttribute("aria-label")).toBe("Running: sample-app 43% · 2 queued");
};

const testCase2 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.textContent).not.toContain("%");
  await waitFor(() => {
    expect(created.mock.calls).toHaveLength(1);
  });
  lastSource().emit("progress", progress);
  expect(await screen.findByText(/43%/)).toBeDefined();
};

const testCase3 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.getAttribute("aria-label")).toBe("Running: sample-app · 2 queued");
  const details = within(link).getByText(/2 queued/);
  expect(details.className).toContain("hidden");
  expect(details.className).toContain("sm:inline");
  const name = within(link).getByText(/sample-app/);
  expect(name.className).toContain("hidden");
};

const testCase4 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  const { openScan } = renderChip(api);
  fireEvent.click(await screen.findByRole("link"));
  expect(openScan).toHaveBeenCalledWith("s1");
};

const testCase5 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(null);
  const { container } = render(<SlotChip api={api} openScan={() => () => undefined} />);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(container.textContent).toBe("");
  expect(created.mock.calls).toHaveLength(0);
};

const testCase6 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  const { container } = render(<SlotChip api={api} openScan={() => () => undefined} />);
  await screen.findByRole("link");
  expect(within(container).queryByRole("status")).toBeNull();
};

describe("SlotChip", () => {
  afterEach(() => {
    // Unmount while EventSource is still available: cleanup may flush a
    // pending progress effect before the component is removed.
    cleanup();
    vi.unstubAllGlobals();
    created.mockClear();
  });

  it("shows the active scan with percent and queued count", testCase1);

  it("waits for the first progress event before showing a percent", testCase2);

  it("keeps details for wide screens only", testCase3);

  it("opens the active scan on click", testCase4);

  it("renders nothing when the slot is free", testCase5);

  it("adds no live region of its own", testCase6);
});
