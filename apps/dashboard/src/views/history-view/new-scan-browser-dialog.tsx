import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { FolderBrowser } from "../../components/folder-browser/folder-browser.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";

/** Folder-browser dialog behind the target picker's Browse button. The
 * choice fills the Target directory field; closing returns to the form. */

export const BrowserDialog = ({
  api,
  url,
  recentTargets,
  open,
  setUrl,
  onClose,
}: {
  readonly api: DashboardApi;
  readonly url: UrlState;
  readonly recentTargets: readonly string[];
  readonly open: boolean;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly onClose: () => void;
}): React.JSX.Element | null =>
  open ? (
    <FolderBrowser
      api={api}
      initialPath={url.path}
      recentTargets={recentTargets}
      onSelect={(path: string) => {
        setUrl({ path }, "replace");
      }}
      onClose={onClose}
    />
  ) : null;
