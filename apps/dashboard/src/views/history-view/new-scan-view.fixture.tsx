import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { expect, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { StreamOption } from "../../api/types.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import { makeDefaultUrlState } from "../../test-utils/fixtures.js";
import { NewScanView } from "./new-scan-view.js";

export const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
  { id: "pi", label: "pi secrets", kind: "detector", preflight: { ok: true } },
  {
    id: "oss",
    label: "OSS bundle",
    kind: "detector",
    tools: ["gitleaks", "fio"],
    preflight: { ok: true },
  },
];

interface NavigationLog {
  readonly at: (index: number) => NavMode | undefined;
}

export interface NewScanHarness {
  readonly url: () => UrlState;
  readonly navigation: NavigationLog;
}

export const makeApi = (): DashboardApi =>
  ({
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({
      options: OPTIONS,
    }),
    listScans: vi.fn<DashboardApi["listScans"]>().mockResolvedValue({ scans: [], total: 0 }),
    createScan: vi.fn<DashboardApi["createScan"]>().mockResolvedValue({ id: "s-new" }),
    queueTicket: vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValue({ state: "queued", position: 1 }),
    cancelQueued: vi.fn<DashboardApi["cancelQueued"]>().mockResolvedValue(undefined),
    queue: vi.fn<DashboardApi["queue"]>().mockResolvedValue({
      items: [],
      active: null,
    }),
    fs: vi.fn<DashboardApi["fs"]>().mockResolvedValue({
      path: "/home/op",
      parent: null,
      entries: [],
    }),
    scan: vi.fn<DashboardApi["scan"]>(),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: "same",
      headNow: "same",
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
  }) as unknown as DashboardApi;

/** Real UrlState behind the view so controlled inputs can round-trip. */
export const renderNewScan = (
  api: DashboardApi,
  initial: Partial<UrlState> = {},
): NewScanHarness => {
  const navigation = vi.fn<(mode: NavMode) => void>();
  const initialUrl: UrlState = { ...makeDefaultUrlState(), view: "new", ...initial };
  const Harness = () => {
    const [url, setUrlState] = useState<UrlState>(initialUrl);
    const setUrl = useCallback((patch: Partial<UrlState>, mode: NavMode) => {
      navigation(mode);
      setUrlState((prev) => ({ ...prev, ...patch }));
    }, []);
    return (
      <>
        <output data-testid="url">{JSON.stringify(url)}</output>
        <NewScanView api={api} url={url} setUrl={setUrl} />
      </>
    );
  };
  render(<Harness />);
  return {
    url: () => JSON.parse(screen.getByTestId("url").textContent) as UrlState,
    navigation: { at: (index) => navigation.mock.calls.at(index)?.[0] },
  };
};

/** Type a target path, then wait for the stream-options probe so a slow
 * runner never clicks Start scan mid-reload. */
export const fillPath = async (api: DashboardApi, value: string): Promise<void> => {
  fireEvent.change(screen.getByLabelText(/target directory/i), {
    target: { value },
  });
  await waitFor(() => {
    expect(api.streams).toHaveBeenCalled();
  });
};

export const getInput = (label: string | RegExp): HTMLInputElement => {
  const input =
    typeof label === "string"
      ? screen.getByRole("checkbox", { name: label })
      : screen.getByLabelText(label);
  if (!(input instanceof HTMLInputElement)) {
    throw new TypeError(`expected an input for label ${String(label)}`);
  }
  return input;
};
