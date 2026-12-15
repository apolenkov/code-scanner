import { useCallback } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { useResource } from "../../hooks/use-now/use-resource.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";

/** Busy-slot notice: resume and add-stream stay a `scan-already-running`
 * refusal while another scan runs — never a queue ticket. The notice says
 * so in plain words and links to the active scan when it is known. */

/** A modified or non-primary click belongs to the browser (new tab, new
 * window): only a plain left click becomes an in-app navigation. */
const isBrowserNavigation = (event: React.MouseEvent<HTMLAnchorElement>): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

interface BusySlotNoticeProps {
  readonly api: DashboardApi;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const ActiveScanLink = ({
  scanId,
  setUrl,
}: {
  readonly scanId: string;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <>
    {" or "}
    <a
      href={`?scan=${encodeURIComponent(scanId)}`}
      onClick={(event) => {
        if (isBrowserNavigation(event)) {
          return;
        }
        event.preventDefault();
        setUrl({ scan: scanId }, "push");
      }}
      className="underline underline-offset-2"
    >
      open it
    </a>
    .
  </>
);

export const BusySlotNotice = ({ api, setUrl }: BusySlotNoticeProps): React.JSX.Element => {
  const active = useResource(useCallback(() => api.queue().then((queue) => queue.active), [api]));
  const target = active.data;
  return (
    <p role="alert" className="text-sm text-sev-high">
      Another scan is running. Wait for it to finish
      {target === undefined || target === null ? (
        "."
      ) : (
        <ActiveScanLink scanId={target.scanId} setUrl={setUrl} />
      )}
    </p>
  );
};
