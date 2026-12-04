import type { MouseEvent } from "react";

import type { DashboardApi } from "./api/dashboard-api.js";
import { createHttpApi } from "./api/http-api.js";
import { SlotChip } from "./components/slot-chip.js";
import { useDocumentTitle } from "./hooks/use-document-title.js";
import { useTheme } from "./hooks/use-theme.js";
import type { NavMode } from "./hooks/use-url-state.js";
import { useUrlState } from "./hooks/use-url-state.js";
import type { UrlState } from "./model/url-state.js";
import { HistoryView } from "./views/history-view.js";
import { NewScanView } from "./views/new-scan-view.js";
import { ProjectsView } from "./views/projects-view.js";
import { ScanDetailView } from "./views/scan-detail-view.js";

const DEFAULT_API = createHttpApi();

const THEME_ORDER = ["system", "light", "dark"] as const;

/** One cycle button: system → light → dark. The label names the current
 * choice so the state is visible without opening anything. */
const ThemeCycle = ({
  theme,
}: {
  readonly theme: ReturnType<typeof useTheme>;
}) => {
  const next =
    THEME_ORDER[(THEME_ORDER.indexOf(theme.choice) + 1) % THEME_ORDER.length] ??
    "system";
  return (
    <button
      type="button"
      aria-label={`Theme: ${theme.choice}`}
      title="Switch theme"
      onClick={() => theme.setChoice(next)}
      className="min-h-8 rounded-[2px] border border-transparent px-2.5 text-xs text-ink-2 hover:bg-surface"
    >
      {theme.choice === "system"
        ? "☾ Theme"
        : theme.choice === "light"
          ? "☀ Theme"
          : "☾ Theme"}
    </button>
  );
};

/** A modified or non-primary click belongs to the browser (new tab, new
 * window): only a plain left click becomes an in-app navigation. */
const isBrowserNavigation = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button !== 0 ||
  event.metaKey ||
  event.ctrlKey ||
  event.shiftKey ||
  event.altKey;

const NavLink = ({
  href,
  active,
  patch,
  navigate,
  keepNarrow,
  children,
}: {
  readonly href: string;
  readonly active: boolean;
  readonly patch: Partial<UrlState>;
  readonly navigate: (
    patch: Partial<UrlState>,
    mode: NavMode,
  ) => (event: MouseEvent<HTMLAnchorElement>) => void;
  readonly keepNarrow?: boolean;
  readonly children: React.ReactNode;
}) => (
  <a
    href={href}
    {...(active ? { "aria-current": "page" as const } : {})}
    onClick={navigate(patch, "push")}
    className={`inline-flex min-h-8 items-center whitespace-nowrap rounded-[2px] px-2 py-1 text-ink hover:bg-surface ${keepNarrow === true ? "shrink-0" : ""}`}
  >
    {children}
  </a>
);

const MainNav = ({
  state,
  navigate,
}: {
  readonly state: UrlState;
  readonly navigate: (
    patch: Partial<UrlState>,
    mode: NavMode,
  ) => (event: MouseEvent<HTMLAnchorElement>) => void;
}) => {
  const on = (view: UrlState["view"]): boolean =>
    state.scan === null && state.view === view;
  const links = [
    { href: "?view=projects", view: "projects", label: "Projects" },
    { href: "/", view: "history", label: "History" },
    { href: "?view=new", view: "new", label: "New scan", narrow: true },
  ] as const;
  return (
    <nav aria-label="Main" className="flex items-center gap-x-1 text-xs">
      {links.map((link) => (
        <NavLink
          key={link.href}
          href={link.href}
          active={on(link.view)}
          patch={{ view: link.view, scan: null }}
          navigate={navigate}
          {...("narrow" in link ? { keepNarrow: true } : {})}
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
};

const Header = ({
  api,
  theme,
  state,
  setUrl,
}: {
  readonly api: DashboardApi;
  readonly theme: ReturnType<typeof useTheme>;
  readonly state: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => {
  const navigate =
    (patch: Partial<UrlState>, mode: NavMode) =>
    (event: MouseEvent<HTMLAnchorElement>): void => {
      if (isBrowserNavigation(event)) {
        return;
      }
      event.preventDefault();
      setUrl(patch, mode);
    };
  return (
    <header className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule py-1 sm:gap-x-5">
      <a
        href="/"
        className="whitespace-nowrap font-mono text-sm text-ink"
        onClick={navigate({ view: "history", scan: null }, "push")}
      >
        code-scanner
      </a>
      <MainNav state={state} navigate={navigate} />
      <span className="ml-auto inline-flex items-center gap-1">
        <SlotChip
          api={api}
          openScan={(scanId) => navigate({ scan: scanId }, "push")}
        />
        <ThemeCycle theme={theme} />
      </span>
    </header>
  );
};

const ViewBody = ({
  api,
  state,
  setUrl,
}: {
  readonly api: DashboardApi;
  readonly state: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) =>
  state.scan !== null ? (
    <ScanDetailView
      key={state.scan}
      api={api}
      scanId={state.scan}
      url={state}
      setUrl={setUrl}
    />
  ) : state.view === "new" ? (
    <NewScanView api={api} url={state} setUrl={setUrl} />
  ) : state.view === "projects" ? (
    <ProjectsView api={api} setUrl={setUrl} />
  ) : (
    <HistoryView api={api} url={state} setUrl={setUrl} />
  );

export const App = ({ api = DEFAULT_API }: { readonly api?: DashboardApi }) => {
  const { state, setUrl } = useUrlState();
  const theme = useTheme();

  // The scan detail view names its own title (repo) once loaded.
  useDocumentTitle(
    state.scan !== null
      ? undefined
      : state.view === "new"
        ? "New scan"
        : state.view === "projects"
          ? "Projects"
          : "Scan history",
  );
  return (
    <div className="min-h-screen bg-bg text-ink">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="mx-auto max-w-[1440px] px-5">
        <Header api={api} theme={theme} state={state} setUrl={setUrl} />
        <main id="main" tabIndex={-1}>
          <ViewBody api={api} state={state} setUrl={setUrl} />
        </main>
      </div>
    </div>
  );
};
