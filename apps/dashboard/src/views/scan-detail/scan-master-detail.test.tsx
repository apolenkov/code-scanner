import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import { useUrlState } from "../../hooks/common/use-url-state.js";
import type { ScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { TreeFilter } from "../../model/files/tree/tree-visible.js";
import { parseUrlState, serializeUrlState } from "../../model/url-state.js";
import { makeApiFile, makeDefaultUrlState, makeScanDetail } from "../../test-utils/fixtures.js";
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
