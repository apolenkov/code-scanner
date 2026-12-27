import type { FindingSortBy, GroupBy } from "@codescan/viewer";

/** Single source of truth for the dashboard's URL query state:
 * the screen is derived from `view`/`scan`, catalog controls live in
 * group/sort/kind/detector/severity/verdict/q/file, launch inputs in
 * path/streams/deadline/resume/add. Absent parameter = default; empty values
 * are never serialized. */

export type DashboardView = "history" | "new" | "projects";

export interface UrlState {
  readonly view: DashboardView;
  readonly scan: string | null;
  readonly group: GroupBy;
  readonly sort: FindingSortBy;
  readonly kind: string | null;
  readonly detector: string | null;
  readonly severity: string | null;
  readonly verdict: string | null;
  readonly q: string | null;
  readonly tq: string | null;
  /** Exact raw folder scope for the inspector action, not typed search. */
  readonly treeFolder?: string | null;
  readonly file: string | null;
  readonly repo: string | null;
  readonly path: string | null;
  readonly streams: readonly string[];
  readonly deadline: string | null;
  readonly resume: string | null;
  readonly add: string | null;
}

const DEFAULT_URL_STATE: Pick<UrlState, "group" | "sort"> = {
  group: "kind",
  sort: "severity",
};

/** Leaving the form for a scan's detail page drops every launch input. */
export const LEFT_NEW_SCAN = {
  view: "history",
  resume: null,
  add: null,
  path: null,
  streams: [],
  deadline: null,
} as const;

const GROUP_VALUES: readonly GroupBy[] = [
  "none",
  "file",
  "kind",
  "detector",
  "severity",
  "directory",
];

const SORT_VALUES: readonly FindingSortBy[] = ["severity", "file", "source"];

const DEADLINE_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const textParam = (params: URLSearchParams, key: string): string | null => {
  const value = params.get(key);
  return value === null || value === "" ? null : value;
};

const parseView = (params: URLSearchParams): DashboardView => {
  const view = params.get("view");
  return view === "new" || view === "projects" ? view : "history";
};

export const parseUrlState = (search: string): UrlState => {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const groupParam = params.get("group");
  const sortParam = params.get("sort");
  const deadlineParam = textParam(params, "deadline");
  const streamsParam = params.get("streams");
  const treeFolder = textParam(params, "treeFolder");
  return {
    view: parseView(params),
    scan: textParam(params, "scan"),
    group: GROUP_VALUES.find((value) => value === groupParam) ?? "kind",
    sort: SORT_VALUES.find((value) => value === sortParam) ?? "severity",
    kind: textParam(params, "kind"),
    detector: textParam(params, "detector"),
    severity: textParam(params, "severity"),
    verdict: textParam(params, "verdict"),
    q: textParam(params, "q"),
    tq: textParam(params, "tq"),
    ...(treeFolder === null ? {} : { treeFolder }),
    file: textParam(params, "file"),
    repo: textParam(params, "repo"),
    path: textParam(params, "path"),
    streams: streamsParam === null ? [] : streamsParam.split(",").filter((part) => part.length > 0),
    deadline: deadlineParam !== null && DEADLINE_PATTERN.test(deadlineParam) ? deadlineParam : null,
    resume: textParam(params, "resume"),
    add: textParam(params, "add"),
  };
};

const setParam = (params: URLSearchParams, key: string, value: string | null): void => {
  if (value !== null && value !== "") {
    params.set(key, value);
  }
};

const setTreeParams = (params: URLSearchParams, state: UrlState): void => {
  setParam(params, "tq", state.tq);
  setParam(params, "treeFolder", state.treeFolder ?? null);
};

export const serializeUrlState = (state: UrlState): string => {
  const params = new URLSearchParams();
  if (state.view !== "history") {
    params.set("view", state.view);
  }
  setParam(params, "scan", state.scan);
  if (state.group !== DEFAULT_URL_STATE.group) {
    params.set("group", state.group);
  }
  if (state.sort !== DEFAULT_URL_STATE.sort) {
    params.set("sort", state.sort);
  }
  setParam(params, "kind", state.kind);
  setParam(params, "detector", state.detector);
  setParam(params, "severity", state.severity);
  setParam(params, "verdict", state.verdict);
  setParam(params, "q", state.q);
  setTreeParams(params, state);
  setParam(params, "file", state.file);
  setParam(params, "repo", state.repo);
  setParam(params, "path", state.path);
  if (state.streams.length > 0) {
    params.set("streams", state.streams.join(","));
  }
  setParam(params, "deadline", state.deadline);
  setParam(params, "resume", state.resume);
  setParam(params, "add", state.add);
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
};

/** Shallow merge of a patch into state. The file drawer is dropped only by
 * callers that pass `file: null` explicitly — an omitted key survives. */
export const patchUrlState = (state: UrlState, patch: Partial<UrlState>): UrlState => ({
  ...state,
  ...patch,
});
