import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { ApiError } from "../../api/http-api/http-api.js";
import type { ScanDetail } from "../../hooks/use-scan-detail/use-scan-detail.js";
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

const detailOf = (findings: readonly unknown[]) =>
  ({
    catalogResource: {
      loading: false,
      error: undefined,
      data: {
        fileRows: [makeApiFile({ path: "src/a.ts" })],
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
