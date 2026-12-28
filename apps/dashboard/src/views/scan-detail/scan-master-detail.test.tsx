import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import { CatalogView } from "../../components/catalog/catalog-view.js";
import { InspectorFocusScope } from "../../hooks/catalog/use-inspector-focus.js";
import { useUrlState } from "../../hooks/common/use-url-state.js";
import type { ScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { TreeFilter } from "../../model/files/tree/tree-visible.js";
import { parseUrlState, serializeUrlState } from "../../model/url-state.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeFile,
  makeFinding,
  makeScanDetail,
} from "../../test-utils/fixtures.js";
import { MasterDetail } from "./scan-master-detail.js";

const withoutHead = (detail: ReturnType<typeof makeScanDetail>) =>
  Object.fromEntries(Object.entries(detail).filter(([key]) => key !== "head")) as ReturnType<
    typeof makeScanDetail
  >;

const testCase1 = async (): Promise<void> => {
  const headless = withoutHead(makeScanDetail({ id: "s1", headNow: "zzz999" }));
  const api = apiOf(Promise.resolve({ ok: true, context: true }), () =>
    Promise.reject(ApiError({ code: "not-found", message: "gone", status: 404 })),
  );
  render(
    <MasterDetail
      api={api}
      scan={headless}
      detail={detailOf([finding])}
      url={{ ...makeDefaultUrlState(), file: "src/a.ts" }}
      setUrl={vi.fn()}
      treeFilter="all"
      onTreeFilterChange={vi.fn()}
      onCopied={vi.fn()}
    />,
  );
  // The medium finding auto-loads once health confirms context (jsdom 30
  // reaches that before the click), so only click while still collapsed.
  const toggle = await screen.findByRole("button", {
    name: /^(Show in context|Hide context)$/,
  });
  if (toggle.textContent === "Show in context") {
    fireEvent.click(toggle);
  }
  await waitFor(() => {
    expect(screen.getByText(/not in scan commit unknown/)).toBeDefined();
  });
  expect(screen.queryByText(/zzz999/)).toBeNull();
};

const testCase2 = (): void => {
  const health = Promise.withResolvers<{ ok: boolean; context?: boolean }>();
  const api = apiOf(health.promise, () => Promise.reject(new Error("must not be called")));
  render(
    <MasterDetail
      api={api}
      scan={makeScanDetail({ id: "s1" })}
      detail={detailOf([finding])}
      url={{ ...makeDefaultUrlState(), file: "src/a.ts" }}
      setUrl={vi.fn()}
      treeFilter="all"
      onTreeFilterChange={vi.fn()}
      onCopied={vi.fn()}
    />,
  );
  expect(screen.getByText(/Context is off/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Show in context" })).toBeNull();
  health.resolve({ ok: true, context: true });
};

const finding = {
  id: "f1",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "medium",
  span: { startLine: 10, endLine: 10 },
  excerpt: "ab…yz [5]",
  confidence: "low",
  detectorVersion: "pi@1",
} as const;

const detailOf = (findings: readonly unknown[], fileRows = [makeApiFile({ path: "src/a.ts" })]) =>
  ({
    catalogResource: {
      loading: false,
      error: undefined,
      data: {
        fileRows,
        findings: [...findings],
      },
      reload: vi.fn(),
    },
    catalogError: undefined,
    showLive: false,
    plannedPaths: undefined,
    plannedTruncated: false,
  }) as unknown as ScanDetail;

const apiOf = (
  health: Promise<{ ok: boolean; context?: boolean }>,
  context: DashboardApi["context"],
) =>
  ({
    health: vi.fn(() => health),
    context: vi.fn(context),
  }) as unknown as DashboardApi;

describe("MasterDetail context wiring", () => {
  it("reports an unknown commit instead of the worktree head", testCase1);

  it("hides context until health confirms it", testCase2);
});

const byteFolder = ".git/[bytes:636166e9]";
const byteFile = ".git/[bytes:636166e92f612e7473]";
const literalFile = "caf\\xE9/b.ts";

const FolderActionHarness = () => {
  const { state, setUrl } = useUrlState();
  const [filter, changeFilter] = useState<TreeFilter>("all");
  const detail = detailOf(
    [],
    [byteFile, literalFile].map((path) =>
      makeApiFile({ path, verdict: "error", errorCode: "file-path-encoding" }),
    ),
  );
  return (
    <MasterDetail
      api={apiOf(Promise.resolve({ ok: true }), () => Promise.reject(new Error("unused")))}
      scan={makeScanDetail({ id: "byte-folder" })}
      detail={detail}
      url={state}
      setUrl={setUrl}
      treeFilter={filter}
      onTreeFilterChange={changeFilter}
      onCopied={vi.fn()}
    />
  );
};

const expectTreeFile = (visible: string, hidden: string): Promise<void> =>
  waitFor(() => {
    const tree = within(screen.getByRole("tree"));
    expect(tree.getByText(visible)).toBeDefined();
    expect(tree.queryByText(hidden)).toBeNull();
  });

const openFolderScope = () => {
  fireEvent.click(screen.getByRole("button", { name: "Expand problems here" }));
  const scoped = window.location.search;
  expect(parseUrlState(scoped)).toMatchObject({ tq: "caf\\xE9", treeFolder: byteFolder });
  const search = screen.getByRole<HTMLInputElement>("searchbox", { name: "Filter files" });
  expect(search.value).toBe("caf\\xE9");
  return { scoped, search };
};

const setupFolderAction = (): void => {
  const original = window.location.href;
  onTestFinished(() => {
    window.history.replaceState({}, "", original);
  });
  const initial = serializeUrlState({ ...makeDefaultUrlState(), file: byteFolder });
  window.history.replaceState({}, "", initial);
  render(<FolderActionHarness />);
};

it("scopes the folder action by raw URL key and clears it on search edit or clear", async () => {
  setupFolderAction();
  const { search } = openFolderScope();
  await expectTreeFile("a.ts", "b.ts");
  fireEvent.change(search, { target: { value: "b.ts" } });
  expect(parseUrlState(window.location.search).treeFolder).toBeUndefined();
  await expectTreeFile("b.ts", "a.ts");
  openFolderScope();
  fireEvent.change(search, { target: { value: "" } });
  expect(parseUrlState(window.location.search).treeFolder).toBeUndefined();
  await waitFor(() => {
    const tree = within(screen.getByRole("tree"));
    expect(tree.getByText("a.ts")).toBeDefined();
    expect(tree.getByText("b.ts")).toBeDefined();
  });
});

it("restores exact folder scope through browser back and forward", async () => {
  setupFolderAction();
  const { scoped, search } = openFolderScope();
  await expectTreeFile("a.ts", "b.ts");
  window.history.pushState({}, "", scoped);
  fireEvent.change(search, { target: { value: "b.ts" } });
  await expectTreeFile("b.ts", "a.ts");
  window.history.back();
  await expectTreeFile("a.ts", "b.ts");
  expect(parseUrlState(window.location.search).treeFolder).toBe(byteFolder);
  window.history.forward();
  await expectTreeFile("b.ts", "a.ts");
  expect(parseUrlState(window.location.search).treeFolder).toBeUndefined();
});

const focusFindings = [10, 20, 30, 40].map((line) =>
  makeFinding({
    id: `fixture-${String(line)}`,
    span: { startLine: line, endLine: line },
  }),
);
const focusFile = "src/a.ts";
const focusApi = apiOf(Promise.resolve({ ok: true, context: false }), () =>
  Promise.reject(new Error("unused")),
);
const focusDetail = detailOf(focusFindings, [makeApiFile({ path: focusFile })]);
const focusFiles = [makeFile({ path: focusFile, findingIds: focusFindings.map(({ id }) => id) })];

const gateApi = apiOf(Promise.resolve({ ok: true, context: true }), () =>
  Promise.reject(new Error("must not be called")),
);
const gateDetail = detailOf(
  [
    makeFinding({
      kind: "credential-secret",
      severity: "high",
      paths: [focusFile],
      span: { startLine: 10, endLine: 10 },
    }),
  ],
  [makeApiFile({ path: focusFile })],
);

interface FocusHarnessProps {
  readonly gate?: boolean;
  readonly refresh?: boolean;
}
const focusDetailOf = (gate: boolean, refresh: boolean) => {
  if (gate) return gateDetail;
  return refresh ? detailOf([...focusFindings]) : focusDetail;
};

const CatalogInspectorHarness = ({ gate = false, refresh = false }: FocusHarnessProps) => {
  const { state, setUrl } = useUrlState();
  return (
    <InspectorFocusScope selected={state.file}>
      <MasterDetail
        api={gate ? gateApi : focusApi}
        scan={makeScanDetail({ id: "focus" })}
        detail={focusDetailOf(gate, refresh)}
        url={state}
        setUrl={setUrl}
        treeFilter="all"
        onTreeFilterChange={vi.fn()}
        onCopied={vi.fn()}
      />
      <CatalogView findings={focusFindings} files={focusFiles} url={state} setUrl={setUrl} />
    </InspectorFocusScope>
  );
};

const openHarness = (gate = false, file: string | null = null) => {
  const original = window.location.href;
  onTestFinished(() => {
    window.history.replaceState({}, "", original);
  });
  window.history.replaceState(
    {},
    "",
    serializeUrlState({ ...makeDefaultUrlState(), group: "file", file }),
  );
  return render(<CatalogInspectorHarness gate={gate} />);
};

const setupCatalogInspector = (gate = false): HTMLButtonElement[] => {
  openHarness(gate);
  return screen.getAllByRole<HTMLButtonElement>("button", { name: "Open in inspector" });
};

const openCard = (button: HTMLButtonElement, line: number): HTMLElement => {
  button.focus();
  fireEvent.click(button);
  const summary = within(screen.getByRole("complementary", { name: "Inspector" }))
    .getByText(`L${String(line)}`)
    .closest("summary");
  if (!(summary instanceof HTMLElement)) throw new TypeError("missing finding summary");
  expect(document.activeElement).toBe(summary);
  expect(summary.closest("details")?.open).toBe(true);
  return summary;
};

it("opens the exact wide finding from the catalog and restores that opener on close", () => {
  const [, second] = setupCatalogInspector();
  if (second === undefined) throw new Error("missing second finding");
  openCard(second, 20);
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(parseUrlState(window.location.search).file).toBeNull();
  expect(document.activeElement).toBe(second);
});

it("retargets the same file and returns focus to the latest clicked opener on Escape", () => {
  const [, second, third] = setupCatalogInspector();
  if (second === undefined || third === undefined) throw new Error("missing fixture findings");
  openCard(second, 20);
  const summary = openCard(third, 30);
  fireEvent.keyDown(summary, { key: "Escape" });
  expect(parseUrlState(window.location.search).file).toBeNull();
  expect(document.activeElement).toBe(third);
});

it("keeps narrow catalog inspection modal and restores the actual button", () => {
  vi.stubGlobal(
    "matchMedia",
    vi
      .fn()
      .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const [, second] = setupCatalogInspector();
  if (second === undefined) throw new Error("missing second finding");
  second.focus();
  fireEvent.click(second);
  const dialog = screen.getByRole("dialog");
  const back = within(dialog).getByRole("button", { name: "← Files" });
  expect(document.activeElement).toBe(back);
  fireEvent.click(back);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(second);
});

it("does not steal focus from a direct file selection or a reopened file", () => {
  const [, second] = setupCatalogInspector();
  if (second === undefined) throw new Error("missing second finding");
  openCard(second, 20);
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  const file = screen.getByRole("button", { name: focusFile });
  file.focus();
  fireEvent.click(file);
  expect(document.activeElement).toBe(file);
  expect(
    within(screen.getByRole("complementary", { name: "Inspector" }))
      .getByText("L20")
      .closest("details")?.open,
  ).toBe(false);
});

it("restores the exact tree row after closing a file opened from the tree", () => {
  setupCatalogInspector();
  const row = screen.getByRole("treeitem", { name: /a\.ts/ });
  fireEvent.click(row);
  const close = screen.getByRole("button", { name: "Close inspector" });
  close.focus();
  fireEvent.click(close);
  expect(document.activeElement).toBe(row);
});

it("Escape on the selected file tree row closes the inspector and keeps row focus", () => {
  setupCatalogInspector();
  const row = screen.getByRole("treeitem", { name: /a\.ts/ });
  row.focus();
  fireEvent.click(row);
  expect(parseUrlState(window.location.search).file).toBe(focusFile);
  fireEvent.keyDown(row, { key: "Escape" });
  expect(parseUrlState(window.location.search).file).toBeNull();
  expect(screen.queryByRole("button", { name: "Close inspector" })).toBeNull();
  expect(document.activeElement).toBe(row);
});

it("returns to the tree rather than a stale catalog opener", () => {
  const [first] = setupCatalogInspector();
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const row = screen.getByRole("treeitem", { name: /a\.ts/ });
  fireEvent.click(row);
  const close = screen.getByRole("button", { name: "Close inspector" });
  close.focus();
  fireEvent.keyDown(close, { key: "Escape" });
  expect(document.activeElement).toBe(row);
});

it("does not close the selected file on Escape in tree search", () => {
  const [first] = setupCatalogInspector();
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const search = screen.getByRole("searchbox", { name: "Filter files" });
  search.focus();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(parseUrlState(window.location.search).file).toBe(focusFile);
  expect(document.activeElement).toBe(search);
});

it("returns to the exact tree row when Back removes the file selection", async () => {
  setupCatalogInspector();
  const row = screen.getByRole("treeitem", { name: /a\.ts/ });
  fireEvent.click(row);
  const close = screen.getByRole("button", { name: "Close inspector" });
  close.focus();
  window.history.back();
  await waitFor(() => {
    expect(parseUrlState(window.location.search).file).toBeNull();
    expect(document.activeElement).toBe(row);
  });
});

const useNarrowViewport = (): void => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
};

it.each([false, true])(
  "Escape cancels the confirmation before closing (narrow=%s)",
  async (narrow) => {
    if (narrow) useNarrowViewport();
    setupCatalogInspector(true);
    vi.mocked(gateApi.context).mockClear();
    const row = screen.getByRole("treeitem", { name: /a\.ts/ });
    fireEvent.click(row);
    const show = await screen.findByRole("button", { name: "Show in context" });
    fireEvent.click(show);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(screen.queryByText("Show it on screen?")).toBeNull();
    expect(parseUrlState(window.location.search).file).toBe(focusFile);
    const restored = screen.getByRole("button", { name: "Show in context" });
    expect(document.activeElement).toBe(restored);
    expect(gateApi.context).not.toHaveBeenCalled();
    fireEvent.keyDown(restored, { key: "Escape" });
    expect(parseUrlState(window.location.search).file).toBeNull();
    expect(document.activeElement).toBe(row);
  },
);

it("does not reclaim the opener on refresh while typing in the catalog", () => {
  const view = openHarness();
  const first = screen.getAllByRole<HTMLButtonElement>("button", { name: "Open in inspector" })[0];
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const search = screen.getByRole("searchbox", { name: "Search Findings" });
  search.focus();
  view.rerender(<CatalogInspectorHarness refresh />);
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: "Escape" });
  expect(parseUrlState(window.location.search).file).toBe(focusFile);
  expect(document.activeElement).toBe(search);
});

it("returns a direct link to the exact row on explicit close", () => {
  openHarness(false, focusFile);
  const row = screen.getByRole("treeitem", { name: /a\.ts/ });
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(document.activeElement).toBe(row);
});

it("Back does not steal focus from a search outside the inspector", async () => {
  const [first] = setupCatalogInspector();
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const search = screen.getByRole("searchbox", { name: "Filter files" });
  search.focus();
  window.history.back();
  await waitFor(() => {
    expect(parseUrlState(window.location.search).file).toBeNull();
    expect(document.activeElement).toBe(search);
  });
});

it("does not reclaim the finding after a refresh while another tree row has focus", () => {
  const view = openHarness();
  const first = screen.getAllByRole<HTMLButtonElement>("button", { name: "Open in inspector" })[0];
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const folder = screen.getAllByRole("treeitem").find((row) => row.dataset.path === "src");
  if (folder === undefined) throw new Error("missing folder");
  folder.focus();
  view.rerender(<CatalogInspectorHarness refresh />);
  expect(document.activeElement).toBe(folder);
});

it("Escape from the shortcuts checkbox closes the selected file without moving checkbox focus", () => {
  const [first] = setupCatalogInspector();
  if (first === undefined) throw new Error("missing fixture");
  openCard(first, 10);
  const checkbox = screen.getByRole("checkbox", { name: "Enable Character Shortcuts" });
  checkbox.focus();
  fireEvent.keyDown(checkbox, { key: "Escape" });
  expect(parseUrlState(window.location.search).file).toBeNull();
  expect(document.activeElement).toBe(checkbox);
});
