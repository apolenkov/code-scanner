import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { useDocumentTitle } from "../../hooks/common/use-document-title.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import { useScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { OpenStream } from "../../hooks/scan-detail/use-scan-progress.js";
import type { UrlState } from "../../model/url-state.js";
import { ScanDetailBody } from "./scan-detail-body.js";

const PendingScan = ({
  error,
  onRetry,
  inline = false,
}: {
  readonly error?: string;
  readonly onRetry?: () => void;
  readonly inline?: boolean;
}) => (
  <section className="py-2">
    {!inline && <h1 className="text-base text-ink">Scan Details</h1>}
    <p
      role={error === undefined ? undefined : "alert"}
      className={`py-8 ${error === undefined ? "text-sm text-ink-2" : "text-xs text-accent"}`}
    >
      {error ?? "loading scan…"}
    </p>
    {onRetry !== undefined && (
      <button
        type="button"
        onClick={onRetry}
        className="min-h-8 rounded-[2px] border border-control px-3 py-1 text-xs text-ink hover:bg-surface"
      >
        Retry loading scan
      </button>
    )}
  </section>
);

interface ScanDetailViewProps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly openStream?: OpenStream;
}

export const ScanDetailView = (props: ScanDetailViewProps): React.JSX.Element => {
  const { api, scanId, url, setUrl, openStream } = props;
  const detail = useScanDetail({ api, scanId, url, setUrl });
  const scan = detail.scanResource.data;
  useDocumentTitle(scan?.repoName);
  if (detail.scanResource.loading) {
    return <PendingScan />;
  }
  const { error, refreshError, reload } = detail.scanResource;
  if (scan === undefined) {
    return <PendingScan error={error?.message ?? "scan not found"} onRetry={reload} />;
  }
  return (
    <>
      {refreshError !== undefined && (
        <PendingScan inline error={refreshError.message} onRetry={reload} />
      )}
      <ScanDetailBody
        api={api}
        scan={scan}
        detail={detail}
        url={url}
        setUrl={setUrl}
        {...(openStream === undefined ? {} : { openStream })}
      />
    </>
  );
};
