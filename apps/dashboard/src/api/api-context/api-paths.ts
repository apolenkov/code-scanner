/** Dashboard API path + query builders.
 * Split from http-api.ts so the transport file stays in lint budget. */

import type { FilesQuery, FindingsQuery, ScanListQuery } from "./dashboard-api.js";

/** An id interpolated into a path must not smuggle a separator or query. */
export const seg = (value: string): string => encodeURIComponent(value);

type QueryValue = string | number | undefined;

export const buildQuery = (entries: Readonly<Record<string, QueryValue>>): string => {
  const pairs = Object.entries(entries)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]): string[] => [key, String(value)]);
  const query = new URLSearchParams(pairs).toString();
  return query === "" ? "" : `?${query}`;
};

export const scansPath = (query: ScanListQuery): string =>
  `/scans${buildQuery({
    limit: query.limit,
    offset: query.offset,
    status: query.status,
    repo: query.repo,
  })}`;

export const findingsPath = (id: string, query: FindingsQuery): string =>
  `/scans/${seg(id)}/findings${buildQuery({
    kind: query.kind,
    detector: query.detector,
    severity: query.severity,
    q: query.q,
    limit: query.limit,
    offset: query.offset,
  })}`;

export const filesPath = (id: string, query: FilesQuery): string =>
  `/scans/${seg(id)}/files${buildQuery({
    verdict: query.verdict,
    directory: query.directory,
    limit: query.limit,
    offset: query.offset,
  })}`;

export const fsPath = (path?: string, hidden?: boolean): string =>
  `/fs${buildQuery({
    path,
    ...(hidden === true ? { hidden: "1" } : {}),
  })}`;

export interface ContextPathOptions {
  readonly line: number;
  readonly radius?: number;
}

export const contextPath = (id: string, path: string, options: ContextPathOptions): string =>
  `/scans/${seg(id)}/context${buildQuery({
    path,
    line: options.line,
    ...(options.radius === undefined ? {} : { radius: options.radius }),
  })}`;
