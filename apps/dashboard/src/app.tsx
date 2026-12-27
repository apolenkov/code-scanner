import type { MouseEvent } from "react";

import type { DashboardApi } from "./api/contract/dashboard-api.js";
import { createHttpApi } from "./api/http-api/http-api.js";
import { SlotChip } from "./components/queue/slot-chip.js";
import { useDocumentTitle } from "./hooks/common/use-document-title.js";
import { useTheme } from "./hooks/common/use-theme.js";
import type { NavMode } from "./hooks/common/use-url-state.js";
import { useUrlState } from "./hooks/common/use-url-state.js";
import type { UrlState } from "./model/url-state.js";
import { HistoryView } from "./views/history-view/history-view.js";
import { NewScanView } from "./views/new-scan/new-scan-view.js";
import { ProjectsView } from "./views/projects-view/projects-view.js";
import { ScanDetailView } from "./views/scan-detail/scan-detail-view.js";

const DEFAULT_API = createHttpApi();

const THEME_ORDER = ["system", "light", "dark"] as const;

const themeGlyph = (choice: ReturnType<typeof useTheme>["choice"]): string =>
  choice === "light" ? "☀" : "☾";

/** One cycle button: system → light → dark. The label names the current
 * choice so the state is visible without opening anything. */
const ThemeCycle = ({
  theme,
}: {
  readonly theme: ReturnType<typeof useTheme>;
}): React.JSX.Element => {
  const next =
    THEME_ORDER[(THEME_ORDER.indexOf(theme.choice) + 1) % THEME_ORDER.length] ?? "system";
  return (
    <button
      type="button"
      aria-label={`Theme: ${theme.choice}`}
      title="Switch theme"
      onClick={() => {
        theme.setChoice(next);
      }}
      className="min-h-8 rounded-[2px] border border-transparent max-sm:text-base sm:px-2.5 sm:text-xs text-ink-2 hover:bg-surface"
    >
      {themeGlyph(theme.choice)}
      <span className="max-sm:sr-only"> Theme</span>
    </button>
  );
};

/** A modified or non-primary click belongs to the browser (new tab, new
 * window): only a plain left click becomes an in-app navigation. */
const isBrowserNavigation = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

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
    className={`inline-flex min-h-8 items-center whitespace-nowrap rounded-[2px] sm:px-2 py-1 text-ink hover:bg-surface ${keepNarrow === true ? "shrink-0" : ""}`}
  >
    {children}
  </a>
);

interface MainNavProps {
  readonly state: UrlState;
  readonly navigate: (
    patch: Partial<UrlState>,
    mode: NavMode,
  ) => (event: MouseEvent<HTMLAnchorElement>) => void;
}

const MainNav = ({ state, navigate }: MainNavProps) => {
  const on = (view: UrlState["view"]): boolean => state.scan === null && state.view === view;
  const links = [
    { href: "?view=projects", view: "projects", label: "Projects" },
    { href: "/", view: "history", label: "History" },
    { href: "?view=new", view: "new", label: "New scan", narrow: true },
  ] as const;
  return (
    <nav
      aria-label="Main"
      className="@max-[20rem]:order-last flex flex-wrap items-center gap-2 text-xs"
    >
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

const navigationFor =
  (setUrl: (patch: Partial<UrlState>, mode: NavMode) => void) =>
  (patch: Partial<UrlState>, mode: NavMode) =>
  (event: MouseEvent<HTMLAnchorElement>): void => {
    if (isBrowserNavigation(event)) {
      return;
    }
    event.preventDefault();
    setUrl(patch, mode);
  };

interface HeaderProps {
  readonly api: DashboardApi;
  readonly theme: ReturnType<typeof useTheme>;
  readonly state: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const Header = ({ api, theme, state, setUrl }: HeaderProps): React.JSX.Element => {
  const navigate = navigationFor(setUrl);
  return (
    <header className="@container group flex min-h-12 flex-wrap items-center gap-2 border-b border-rule py-1 sm:gap-x-5">
      <a
        href="/"
        className="inline-flex items-center whitespace-nowrap font-mono text-sm max-sm:tracking-tight @max-[20rem]:group-has-[span>a]:text-xs max-sm:@min-[20rem]:group-has-[span>a]:hidden text-ink"
        onClick={navigate({ view: "history", scan: null }, "push")}
      >
        code-scanner
      </a>
      <MainNav state={state} navigate={navigate} />
      <span className="ml-auto inline-flex flex-wrap items-center gap-2">
        <SlotChip api={api} openScan={(scanId) => navigate({ scan: scanId }, "push")} />
        <ThemeCycle theme={theme} />
      </span>
      <p className="order-last min-w-0 basis-full wrap-anywhere text-xs text-ink-2">
        {typeof import.meta.env.VITE_BUILD_LABEL === "string"
          ? import.meta.env.VITE_BUILD_LABEL
          : "Build unknown"}
      </p>
    </header>
  );
};

interface ViewBodyProps {
  readonly api: DashboardApi;
  readonly state: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const ViewBody = ({ api, state, setUrl }: ViewBodyProps): React.JSX.Element => {
  if (state.scan !== null) {
    return (
      <ScanDetailView key={state.scan} api={api} scanId={state.scan} url={state} setUrl={setUrl} />
    );
  }
  if (state.view === "new") {
    return <NewScanView api={api} url={state} setUrl={setUrl} />;
  }
  if (state.view === "projects") {
    return <ProjectsView api={api} setUrl={setUrl} />;
  }
  return <HistoryView api={api} url={state} setUrl={setUrl} />;
};

const documentTitle = (state: UrlState): string | undefined => {
  if (state.scan !== null) {
    return undefined;
  }
  if (state.view === "new") {
    return "New scan";
  }
  if (state.view === "projects") {
    return "Projects";
  }
  return "Scan history";
};

export const App = ({ api = DEFAULT_API }: { readonly api?: DashboardApi }): React.JSX.Element => {
  const { state, setUrl } = useUrlState();
  const theme = useTheme();

  // The scan detail view names its own title (repo) once loaded.
  useDocumentTitle(documentTitle(state));
  return (
    <div className="min-h-screen bg-bg text-ink">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-5">
        <Header api={api} theme={theme} state={state} setUrl={setUrl} />
        <main id="main" tabIndex={-1}>
          <ViewBody api={api} state={state} setUrl={setUrl} />
        </main>
      </div>
    </div>
  );
};
