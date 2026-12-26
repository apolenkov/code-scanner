import { useCallback, useState } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { isApiError } from "../../api/http-api/http-api.js";
import type { FsListing } from "../../api/types.js";
import { useResource } from "../../hooks/common/use-resource.js";
import { Crumbs, crumbsFor } from "./folder-crumbs.js";
import { FolderOptions } from "./folder-options.js";

interface LoadedListing {
  readonly listing: FsListing;
  readonly error: unknown;
}

const loadListing = (
  api: DashboardApi,
  path: string | undefined,
  hidden: boolean,
): Promise<LoadedListing> =>
  api.fs(path, hidden).then(
    (listing) => ({ listing, error: null }),
    async (error: unknown) => {
      if (path === undefined) {
        throw error;
      }
      return { listing: await api.fs(undefined, hidden), error };
    },
  );

const alertText = (error: unknown): string | null => {
  if (error === null || error === undefined) {
    return null;
  }
  if (isApiError(error) && error.code === "outside-home") {
    return "Folder is outside your home directory";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "The folder could not be loaded";
};

interface SelectActionsProps {
  readonly path: string | undefined;
  readonly onSelect: (path: string) => void;
  readonly onClose: () => void;
  readonly onFocusReady: (element: HTMLElement | null) => void;
}

const SelectActions = ({ path, onSelect, onClose, onFocusReady }: SelectActionsProps) => (
  <div className="flex flex-wrap justify-end gap-2">
    <button
      ref={onFocusReady}
      type="button"
      onClick={onClose}
      className="min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg"
    >
      Cancel
    </button>
    <button
      type="button"
      disabled={path === undefined}
      onClick={() => {
        if (path !== undefined) {
          onSelect(path);
          onClose();
        }
      }}
      className="min-h-8 rounded-[2px] border border-accent px-2 py-1 text-xs text-accent hover:bg-surface disabled:border-rule disabled:text-ink-2"
    >
      Select folder
    </button>
  </div>
);

const BodyAlert = ({ error }: { readonly error: unknown }) => {
  const alert = alertText(error);
  return alert === null ? null : (
    <p role="alert" className="text-xs text-sev-high">
      {alert}
    </p>
  );
};

interface BodyListProps {
  readonly loaded: LoadedListing;
  readonly loadError: Error | undefined;
  readonly active: number;
  readonly parent: string | null;
  readonly onActive: (index: number) => void;
  readonly onNavigate: (path: string | null) => void;
  readonly onFocusReady: (element: HTMLElement | null) => void;
}

const upHandler =
  (parent: string | null, onNavigate: (path: string | null) => void) => (): void => {
    if (parent !== null) {
      onNavigate(parent);
    }
  };

const BodyList = ({
  loaded,
  loadError,
  active,
  parent,
  onActive,
  onNavigate,
  onFocusReady,
}: BodyListProps) => {
  const entries = loaded.listing.entries;
  const safeActive = Math.min(active, Math.max(entries.length - 1, 0));
  return (
    <>
      <BodyAlert error={loaded.error ?? loadError} />
      <FolderOptions
        entries={entries}
        active={safeActive}
        onActive={onActive}
        onFocusReady={onFocusReady}
        onOpen={onNavigate}
        onUp={upHandler(parent, onNavigate)}
      />
      {loaded.listing.truncated === true && (
        <p className="text-xs text-ink-2">Showing the first 2000 folders</p>
      )}
    </>
  );
};

interface BodyProps {
  readonly api: DashboardApi;
  readonly initialPath: string | null;
  readonly dir: string | null;
  readonly hidden: boolean;
  readonly onNavigate: (path: string | null) => void;
  readonly onListNavigate: (path: string | null) => void;
  readonly onFocusReady: (element: HTMLElement | null) => void;
  readonly onSelect: (path: string) => void;
  readonly onClose: () => void;
}

interface BrowserResourceArgs {
  readonly api: DashboardApi;
  readonly initialPath: string | null;
  readonly dir: string | null;
  readonly hidden: boolean;
}

const useBrowserResources = ({ api, initialPath, dir, hidden }: BrowserResourceArgs) => {
  const listing = useResource(
    useCallback(() => loadListing(api, dir ?? undefined, hidden), [api, dir, hidden]),
  );
  const homeRoot = useResource(
    useCallback(
      () => (initialPath === null ? Promise.resolve(null) : api.fs().then((root) => root.path)),
      [api, initialPath],
    ),
  );
  const loaded = listing.data;
  const home = homeRoot.data ?? (dir === null && loaded !== undefined ? loaded.listing.path : null);
  return { listing, loaded, home };
};

const LoadingFolders = () => (
  <div
    aria-label="loading folders"
    className="h-64 motion-safe:animate-pulse border border-rule bg-surface"
  />
);

const FailedListing = ({
  error,
  onSelect,
  onClose,
  onFocusReady,
}: Pick<BodyProps, "onSelect" | "onClose" | "onFocusReady"> & {
  readonly error: Error | undefined;
}) => (
  <>
    <BodyAlert error={error} />
    <SelectActions
      path={undefined}
      onSelect={onSelect}
      onClose={onClose}
      onFocusReady={onFocusReady}
    />
  </>
);

interface LoadedBodyProps extends BodyProps {
  readonly loaded: LoadedListing;
  readonly home: string | null;
  readonly loadError: Error | undefined;
  readonly active: number;
  readonly onActive: (index: number) => void;
}

const LoadedBody = (props: LoadedBodyProps) => (
  <>
    <Crumbs crumbs={crumbsFor(props.loaded.listing, props.home)} onGo={props.onNavigate} />
    <BodyList
      loaded={props.loaded}
      loadError={props.loadError}
      active={props.active}
      parent={props.loaded.listing.parent}
      onActive={props.onActive}
      onNavigate={props.onListNavigate}
      onFocusReady={props.onFocusReady}
    />
    <SelectActions
      path={props.loaded.listing.path}
      onSelect={props.onSelect}
      onClose={props.onClose}
      onFocusReady={props.onFocusReady}
    />
  </>
);

/** Remounted per directory, so the active option starts at the top. */
export const BrowserBody = (props: BodyProps): React.JSX.Element => {
  const { api, initialPath, dir, hidden } = props;
  const [active, setActive] = useState(0);
  const { listing, loaded, home } = useBrowserResources({ api, initialPath, dir, hidden });
  if (listing.loading) return <LoadingFolders />;
  if (loaded === undefined) {
    return <FailedListing {...props} error={listing.error} />;
  }
  return (
    <LoadedBody
      {...props}
      loaded={loaded}
      home={home}
      loadError={listing.error}
      active={active}
      onActive={setActive}
    />
  );
};
