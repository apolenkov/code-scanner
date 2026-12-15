import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { useDocumentTitle } from "../../hooks/poll-delay/use-document-title.js";
import { useScanDetail } from "../../hooks/use-scan-detail/use-scan-detail.js";
import type { OpenStream } from "../../hooks/use-scan-detail/use-scan-progress.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import { ScanDetailBody } from "./scan-detail-body.js";

const PendingScan = ({ error }: { readonly error?: string }) => (
  <section className="py-2">
    <h1 className="text-[15px] text-ink">Scan Details</h1>
    <p
      role={error === undefined ? undefined : "alert"}
      className={`py-8 ${error === undefined ? "text-sm text-ink-2" : "text-xs text-accent"}`}
    >
      {error ?? "loading scan…"}
    </p>
  </section>
);

interface ScanDetailViewProps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly openStream?: OpenStream;
}

export const ScanDetailView = ({
  api,
  scanId,
  url,
  setUrl,
  openStream,
}: ScanDetailViewProps): React.JSX.Element => {
  const detail = useScanDetail({ api, scanId, url, setUrl });
  const scan = detail.scanResource.data;
  useDocumentTitle(scan?.repoName);
  if (detail.scanResource.loading) {
    return <PendingScan />;
  }
  if (detail.scanResource.error !== undefined || scan === undefined) {
    return <PendingScan error={detail.scanResource.error?.message ?? "scan not found"} />;
  }
  return (
    <ScanDetailBody
      api={api}
      scan={scan}
      detail={detail}
      url={url}
      setUrl={setUrl}
      {...(openStream === undefined ? {} : { openStream })}
    />
  );
};
