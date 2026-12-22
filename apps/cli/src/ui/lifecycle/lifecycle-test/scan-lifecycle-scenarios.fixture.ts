import { realpath } from "node:fs/promises";
import { join } from "node:path";

import type { HistoryStore, OpenScanInput } from "@codescan/history";
import { expect } from "vitest";

import { HTTP_STATUS } from "../../../test-utils/async-fixture/test-values.fixture.js";
import type { ApiScanDetail } from "../../cache-warning/dto.js";
import {
  AUTH_HEADERS,
  get,
  post,
  verifyExportedReport,
  waitForTerminal,
} from "./ui-service-harness.fixture.js";

const SCANS_PATH = "/api/scans";

export const verifyAuthGate = async (port: number, repo: string): Promise<void> => {
  // The gate rejects a wrong token before any handler side effects.
  const denied = await post(
    port,
    SCANS_PATH,
    { targetDir: repo, streams: ["oss"], ossTools: ["fio"] },
    { ...AUTH_HEADERS, "x-codescan-token": "wrong-token" },
  );
  expect(denied.status).toBe(HTTP_STATUS.forbidden);
  const emptyList = await get(port, SCANS_PATH).then(
    (res) => res.json() as Promise<{ scans: unknown[]; total: number }>,
  );
  expect(emptyList.total).toBe(0);
};

export const startAuthorizedScan = async (port: number, repo: string): Promise<string> => {
  const started = await post(port, SCANS_PATH, {
    targetDir: repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  expect(started.status).toBe(HTTP_STATUS.created);
  const { id } = (await started.json()) as { id: string };
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
};

export const waitForCompletedScan = async (
  store: HistoryStore,
  id: string,
  repo: string,
): Promise<void> => {
  const scan = await waitForTerminal(store, id);
  expect(scan.status).toBe("completed");
  expect(scan.targetDir).toBe(await realpath(repo));
  expect(scan.headSha).toMatch(/^[0-9a-f]{40,64}$/);
  expect(scan.streams).toEqual(["oss"]);
  // The request snapshot persisted the non-secret input for resume.
  expect(scan.request?.streams).toEqual(["oss"]);
  expect(scan.request?.ossTools).toEqual(["fio"]);
};

export const verifyScanHistoryAndDetail = async (
  store: HistoryStore,
  port: number,
  id: string,
): Promise<void> => {
  // The ledger recorded the scan run with a finished status.
  const runs = store.scanRuns(id);
  expect(runs.length).toBeGreaterThan(0);
  expect(runs.every((run) => run.status === "completed")).toBe(true);
  // Tracked manifest rows landed during the read phase.
  expect(store.manifest(id)?.length).toBe(2);
  // API detail reports the real counts over the consolidated view.
  const detail = await get(port, `/api/scans/${id}`).then(
    (res) => res.json() as Promise<ApiScanDetail>,
  );
  expect(detail).toMatchObject({
    id,
    status: "completed",
    streams: ["oss"],
    counts: { files: 2 },
  });
  expect(detail.counts.findings).toBeGreaterThanOrEqual(1);
  expect(detail.counts.flagged).toBeGreaterThanOrEqual(1);
};

export const verifyMaskedFinding = async (port: number, id: string): Promise<void> => {
  // The finding is real — person-name from the fio engine — and the
  // excerpt reached history already masked (reveal not requested).
  const findings = await get(port, `/api/scans/${id}/findings`).then(
    (res) => res.json() as Promise<{ items: unknown[]; total: number }>,
  );
  expect(findings.total).toBeGreaterThanOrEqual(1);
  const personName = findings.items.find((f) => (f as { kind: string }).kind === "person-name") as
    { excerpt: string; detectors: readonly string[] } | undefined;
  expect(personName).toBeDefined();
  expect(personName?.excerpt).not.toContain("мирно");
  expect(personName?.excerpt).toContain("…");
};

export const exportAuthorizedReport = async (
  port: number,
  id: string,
  root: string,
): Promise<void> => {
  // Report export runs the real portable-history + writer pipeline
  // into an operator-named destination.
  const outDir = join(root, "exported-report");
  const exported = await post(port, `/api/scans/${id}/report`, { outDir });
  expect(exported.status).toBe(HTTP_STATUS.created);
  await verifyExportedReport(exported, outDir);
};

export interface LegacyScanSeed {
  readonly streams: string[];
  readonly piMode: string;
}

export interface LegacyScanCase extends LegacyScanSeed {
  readonly name: string;
  readonly code: string;
}

export interface RemovedFeatureRoute {
  readonly route: string;
  readonly path: string;
  readonly body: (repo: string) => unknown;
}

export const legacyScanCases: readonly LegacyScanCase[] = [
  {
    name: "laya",
    streams: ["oss", "laya"],
    piMode: "full",
    code: "laya-removed",
  },
  {
    name: "triage",
    streams: ["oss"],
    piMode: "triage",
    code: "triage-removed",
  },
];

export const removedFeatureRoutes: readonly RemovedFeatureRoute[] = [
  {
    route: "resume",
    path: SCANS_PATH,
    body: (repo: string) => ({
      targetDir: repo,
      streams: ["oss"],
      ossTools: ["fio"],
      resumeFrom: "old-scan",
    }),
  },
  {
    route: "add-stream",
    path: "/api/scans/old-scan/streams",
    body: () => ({ detectorId: "pi" }),
  },
];

const legacyScanHistory = (
  streams: string[],
  piMode: string,
): Pick<OpenScanInput, "total" | "startedAt" | "request"> => ({
  total: 0,
  startedAt: 1000,
  request: {
    v: 1,
    streams,
    piMode: piMode as "full" | "triage",
    maxFileBytes: 1024,
    inputHashes: {
      internalDomains: "domains",
      roster: "roster",
      customSpecs: "specs",
    },
    detectors: ["oss@0.1.0"],
  },
});

export const seedLegacyScan = (store: HistoryStore, repo: string, scan: LegacyScanSeed): void => {
  store.openScan({
    id: "old-scan",
    targetDir: repo,
    streams: scan.streams,
    configHash: "legacy-config",
    reveal: false,
    ...legacyScanHistory(scan.streams, scan.piMode),
  });
};

export interface RemovedFeatureRejection {
  readonly port: number;
  readonly path: string;
  readonly repo: string;
  readonly requestBody: (repo: string) => unknown;
  readonly code: string;
  readonly store: HistoryStore;
}

export const expectRemovedFeatureRejected = async ({
  port,
  path,
  repo,
  requestBody,
  code,
  store,
}: RemovedFeatureRejection): Promise<void> => {
  const res = await post(port, path, requestBody(repo));
  expect(res.status).toBe(HTTP_STATUS.unprocessable);
  const body = (await res.json()) as {
    error: { code: string; message: string };
  };
  expect(body.error.code).toBe(code);
  expect(body.error.message).toContain("ADR 0009");
  // The scan stays readable and untouched.
  expect(store.getScan("old-scan")?.status).toBe("completed");
};
