import type { FsListing } from "../../api/types.js";

/** Breadcrumb trail over the current listing path. The home root renders
 * as "~"; every ancestor except the current folder is a button. */

interface Crumb {
  readonly label: string;
  readonly path: string | null;
}

export const crumbsFor = (listing: FsListing, home: string | null): readonly Crumb[] => {
  if (home !== null && (listing.path === home || listing.path.startsWith(`${home}/`))) {
    const rest = listing.path
      .slice(home.length)
      .split("/")
      .filter((part) => part.length > 0);
    return [
      { label: "~", path: null },
      ...rest.map((part, index) => ({
        label: part,
        path: `${home}/${rest.slice(0, index + 1).join("/")}`,
      })),
    ];
  }
  return [{ label: listing.path, path: null }];
};

const LeadCrumbs = ({
  crumbs,
  onGo,
}: {
  readonly crumbs: readonly Crumb[];
  readonly onGo: (path: string | null) => void;
}) => (
  <>
    {crumbs.slice(0, -1).map((crumb) => (
      <span key={crumb.label} className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            onGo(crumb.path);
          }}
          className="text-xs text-accent underline underline-offset-2"
        >
          {crumb.label}
        </button>
        <span aria-hidden="true" className="text-xs text-ink-2">
          ›
        </span>
      </span>
    ))}
  </>
);

export const Crumbs = ({
  crumbs,
  onGo,
}: {
  readonly crumbs: readonly Crumb[];
  readonly onGo: (path: string | null) => void;
}): React.JSX.Element | null => {
  const current = crumbs.at(-1);
  if (current === undefined) {
    return null;
  }
  return (
    <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1">
      <LeadCrumbs crumbs={crumbs} onGo={onGo} />
      <span aria-current="page" className="text-xs text-ink">
        {current.label}
      </span>
    </nav>
  );
};
