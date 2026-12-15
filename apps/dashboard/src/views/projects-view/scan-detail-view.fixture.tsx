import { render } from "@testing-library/react";
import { useState } from "react";
import { type Mock, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { StreamOption } from "../../api/types.js";
import type { StreamHandlers } from "../../hooks/use-scan-detail/use-scan-progress.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeFinding,
  makeScanDetail,
} from "../../test-utils/fixtures.js";
import { ScanDetailView } from "./scan-detail-view.js";

const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
];

export const makeApi = (
  detail = makeScanDetail({ id: "s1" }),
  options: readonly StreamOption[] = OPTIONS,
): DashboardApi =>
  ({
    health: vi.fn<DashboardApi["health"]>().mockResolvedValue({ ok: true, context: true }),
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(detail),
    findings: vi
      .fn<DashboardApi["findings"]>()
      .mockResolvedValue({ items: [makeFinding()], total: 1 }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({
      items: [makeApiFile({ path: "src/a.ts" })],
      total: 1,
    }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue(null),
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({ options }),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: "a91c3f",
      headNow: "a91c3f",
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
    addStream: vi.fn<DashboardApi["addStream"]>().mockResolvedValue({ jobId: 7 }),
    stopScan: vi.fn<DashboardApi["stopScan"]>().mockResolvedValue({ status: "stopping" }),
    exportReport: vi.fn<DashboardApi["exportReport"]>().mockResolvedValue({
      outDir: "/reports/export",
      files: ["index.html", "findings.json"],
    }),
  }) as unknown as DashboardApi;

/** Mirrors the app's URL-driven contract: `setUrl` updates the URL state
 * and the view re-renders from it, so dialog/panel state follows the URL
 * (browser Back included). The spy still records every patch. */
const DetailHarness = ({
  api,
  initialUrl,
  setUrl,
  openStream,
}: {
  readonly api: DashboardApi;
  readonly initialUrl: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly openStream?: ((scanId: string, handlers: StreamHandlers) => () => void) | undefined;
}) => {
  const [url, setUrlState] = useState(initialUrl);
  const apply = (patch: Partial<UrlState>, mode: NavMode): void => {
    setUrl(patch, mode);
    setUrlState((current) => ({ ...current, ...patch }));
  };
  return (
    <ScanDetailView
      api={api}
      scanId="s1"
      url={url}
      setUrl={apply}
      {...(openStream === undefined ? {} : { openStream })}
    />
  );
};

export interface DetailHarness {
  readonly setUrl: Mock<(patch: Partial<UrlState>, mode: NavMode) => void>;
  readonly container: HTMLElement;
}

export const renderDetail = (
  api: DashboardApi,
  url: Partial<UrlState> = {},
  openStream?: (scanId: string, handlers: StreamHandlers) => () => void,
): DetailHarness => {
  const setUrl = vi.fn<(patch: Partial<UrlState>, mode: NavMode) => void>();
  const { container } = render(
    <DetailHarness
      api={api}
      initialUrl={{ ...makeDefaultUrlState(), scan: "s1", ...url }}
      setUrl={setUrl}
      openStream={openStream}
    />,
  );
  return { setUrl, container };
};
