import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "./api/contract/dashboard-api.js";
import { App } from "./app.js";
import { installIntersectionObserver } from "./test-utils/fake-io.js";
import {
  makeApiFile,
  makeFinding,
  makeScanDetail,
  makeScanSummary,
} from "./test-utils/fixtures.js";

const THEME_ATTRIBUTE = "data-theme";

const testCase1 = async (): Promise<void> => {
  render(<App api={makeApi()} />);
  const nav = screen.getByRole("navigation", { name: "Main" });
  const history = within(nav).getByRole("link", { name: "History" });
  expect(history.getAttribute("aria-current")).toBe("page");
  fireEvent.click(within(nav).getByRole("link", { name: /new scan/i }));
  expect(await screen.findByLabelText(/target directory/i)).toBeDefined();
  expect(
    within(screen.getByRole("navigation", { name: "Main" }))
      .getByRole("link", { name: /new scan/i })
      .getAttribute("aria-current"),
  ).toBe("page");
};

const testCase2 = (): void => {
  const push = vi.spyOn(window.history, "pushState");
  try {
    render(<App api={makeApi()} />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const link = within(nav).getByRole("link", { name: /new scan/i });
    // A Cmd+click must not become an in-app navigation: the app issues
    // no pushState of its own (jsdom still follows the href afterward —
    // a harness artifact of the browser opening a new tab).
    fireEvent.click(link, { metaKey: true });
    expect(push).not.toHaveBeenCalled();
  } finally {
    push.mockRestore();
  }
};

const testCase3 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.listScans).mockResolvedValue({ scans: [], total: 0 });
  render(<App api={api} />);
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
      name: "Projects",
    }),
  );
  expect(await screen.findByRole("heading", { name: "Projects" })).toBeDefined();
  expect(document.title).toBe("Projects · code-scanner");
};

const testCase4 = (): void => {
  render(<App api={makeApi()} />);
  const button = screen.getByRole("button", { name: "Theme: system" });
  fireEvent.click(button);
  expect(screen.getByRole("button", { name: "Theme: light" })).toBeDefined();
  expect(document.documentElement.dataset.theme).toBe("light");
  fireEvent.click(screen.getByRole("button", { name: "Theme: light" }));
  expect(screen.getByRole("button", { name: "Theme: dark" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Theme: dark" }));
  expect(screen.getByRole("button", { name: "Theme: system" })).toBeDefined();
  expect(document.documentElement.dataset.theme).toBeUndefined();
};

const HOME_LISTING = { path: "/home/op", parent: null, entries: [] };
const EMPTY_QUEUE = { items: [], active: null };

const makeApi = () =>
  ({
    health: vi.fn<DashboardApi["health"]>().mockResolvedValue({ ok: true, context: true }),
    listScans: vi.fn<DashboardApi["listScans"]>().mockResolvedValue({
      scans: [makeScanSummary({ id: "s1" })],
      total: 1,
    }),
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(makeScanDetail({ id: "s1" })),
    findings: vi
      .fn<DashboardApi["findings"]>()
      .mockResolvedValue({ items: [makeFinding()], total: 1 }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({
      items: [makeApiFile({ path: "src/a.ts" })],
      total: 1,
    }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue(null),
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({ options: [] }),
    drift: vi.fn<DashboardApi["drift"]>(),
    createScan: vi.fn<DashboardApi["createScan"]>(),
    addStream: vi.fn<DashboardApi["addStream"]>(),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
    fs: vi.fn<DashboardApi["fs"]>().mockResolvedValue(HOME_LISTING),
    queue: vi.fn<DashboardApi["queue"]>().mockResolvedValue(EMPTY_QUEUE),
    queueTicket: vi.fn<DashboardApi["queueTicket"]>(),
    cancelQueued: vi.fn<DashboardApi["cancelQueued"]>(),
  }) as unknown as DashboardApi;

const testCase5 = async (): Promise<void> => {
  render(<App api={makeApi()} />);
  expect(await screen.findByText("erp-monolith")).toBeDefined();
};

const testCase6 = async (): Promise<void> => {
  render(<App api={makeApi()} />);
  fireEvent.click(screen.getByRole("link", { name: /new scan/i }));
  expect(await screen.findByLabelText(/target directory/i)).toBeDefined();
};

const testCase7 = async (): Promise<void> => {
  window.history.replaceState({}, "", "/?scan=s1&group=file");
  render(<App api={makeApi()} />);
  expect(await screen.findByRole("button", { name: "src/a.ts" })).toBeDefined();
};

const testCase8 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.scan).mockResolvedValue(
    makeScanDetail({ id: "s1", status: "running", interrupted: true }),
  );
  vi.mocked(api.drift).mockResolvedValue({
    headThen: "a91c3f",
    headNow: "a91c3f",
    filesAdded: 0,
    filesRemoved: 0,
    filesModified: 0,
  });
  render(<App api={api} />);
  fireEvent.click(await screen.findByRole("link", { name: /erp-monolith/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Resume scan" }));
  expect(await screen.findByLabelText(/target directory/i)).toBeDefined();
};

const testCase9 = (): void => {
  render(<App api={makeApi()} />);
  const link = screen.getByRole("link", { name: /new scan/i });
  expect(link.classList.contains("whitespace-nowrap")).toBe(true);
  expect(link.classList.contains("shrink-0")).toBe(true);
};

const testCase10 = (): void => {
  render(<App api={makeApi()} />);
  expect(screen.getByRole("banner").classList.contains("flex-wrap")).toBe(true);
};

const testCase11 = async (): Promise<void> => {
  render(<App api={makeApi()} />);
  const skip = screen.getByRole("link", { name: /skip to content/i });
  expect(skip.getAttribute("href")).toBe("#main");
  expect(screen.getByRole("banner")).toBeDefined();
  expect(screen.getByRole("main").id).toBe("main");
  expect(screen.getByRole("banner").closest("main")).toBeNull();
  expect(document.title).toBe("Scan history · code-scanner");
  fireEvent.click(screen.getByRole("link", { name: /new scan/i }));
  expect(await screen.findByLabelText(/target directory/i)).toBeDefined();
  expect(document.title).toBe("New scan · code-scanner");
};

const testCase12 = (): void => {
  render(<App api={makeApi()} />);
  fireEvent.click(screen.getByRole("button", { name: "Theme: system" }));
  expect(document.documentElement.dataset.theme).toBe("light");
  fireEvent.click(screen.getByRole("button", { name: "Theme: light" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(window.localStorage.getItem("codescan:theme")).toBe("dark");
  fireEvent.click(screen.getByRole("button", { name: "Theme: dark" }));
  expect(document.documentElement.dataset.theme).toBeUndefined();
};

describe("App", () => {
  beforeEach(() => {
    installIntersectionObserver();
    window.localStorage.clear();
    document.documentElement.removeAttribute(THEME_ATTRIBUTE);
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("lands on the scan history", testCase5);

  it("navigates to the new-scan form", testCase6);

  it("restores a scan detail from a deep link", testCase7);

  it("resumes an interrupted scan from the detail view into the form", testCase8);

  it("keeps the header New scan link on one line at narrow widths", testCase9);

  it("lets the header wrap instead of overflowing a 375 px screen", testCase10);

  it("has a skip link, banner outside main, and a per-view title", testCase11);

  it("overrides the system theme and persists the choice", testCase12);
});

describe("App main nav", () => {
  it("marks the current section with aria-current", testCase1);

  it("leaves modified clicks to the browser", testCase2);

  it("opens the projects view from the nav", testCase3);

  it("cycles the theme through one button", testCase4);
});

it("renders the injected build label outside the banner", () => {
  vi.stubEnv("VITE_BUILD_LABEL", "Build abc1234 · 2026-12-27 12:34 UTC dirty");
  try {
    render(<App api={makeApi()} />);
    const label = within(screen.getByRole("contentinfo")).getByText(
      "Build abc1234 · 2026-12-27 12:34 UTC dirty",
    );
    expect(label.classList.contains("wrap-anywhere")).toBe(true);
    expect(within(screen.getByRole("banner")).queryByText(/Build abc1234/u)).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("shows an explicit unknown build when metadata is missing", () => {
  vi.stubEnv("VITE_BUILD_LABEL", undefined);
  try {
    render(<App api={makeApi()} />);
    expect(within(screen.getByRole("contentinfo")).getByText("Build unknown")).toBeDefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
