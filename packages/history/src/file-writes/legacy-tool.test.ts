import { DatabaseSync } from "node:sqlite";

import { resumeKey } from "@codescan/core";
import { expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  request,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";

// Emulate a writer that only saved the combined mark and left older keys
// in place, even after a later run of the same tool failed.
const legacyStore = (evidence: string, flagged = false) => {
  const path = dbPathIn(tempDir());
  const store = openStore(path);
  const group = completedGroup(flagged ? { findings: [finding({ engines: ["gitleaks"] })] } : {});
  const paths = evidence === "other paths" ? ["other.ts"] : group.paths;
  const key = resumeKey(group.scan.group, "oss:gitleaks", paths);
  const runId = store.openScan(scanInput({ request: request({ ossTools: ["gitleaks"] }) }));
  store.recordGroup(
    "scan-1",
    { ...group, resumeKeys: evidence === "none" ? [] : [key] },
    { runId },
  );
  if (evidence === "stale") {
    const later = store.openStreamRun("scan-1", "oss:gitleaks", "oss@1", "cfg-1");
    store.finishScanRun(later, { status: "failed" });
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("UPDATE files SET oss_states_json = NULL");
  } finally {
    db.close();
  }
  return store;
};

it.each(["current", "none", "other paths", "stale"])(
  "checks the previous tool against its resume key (%s) before a retry",
  (evidence) => {
    const store = legacyStore(evidence);
    const failed = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    const error = completedGroup({ perStream: [["oss", "error"]], resumeKeys: [] });
    store.recordGroup("scan-1", error, { runId: failed });
    store.finishScanRun(failed, { status: "completed" });
    const runId = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    const group = completedGroup();
    const key = resumeKey(group.scan.group, "oss:fio");
    store.recordGroup("scan-1", { ...group, resumeKeys: [key] }, { runId });
    const marks = store.files("scan-1")[0]?.ossStates;
    expect(marks?.get("fio")).toBe("checked");
    expect(marks?.get("gitleaks")).toBe(evidence === "current" ? "checked" : undefined);
  },
);

const stopAndRetry = (store: ReturnType<typeof legacyStore>, sha: string | undefined): void => {
  const run = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
  const skipped = completedGroup({
    ...(sha === undefined ? {} : { sha256: sha }),
    perStream: [["oss", "skipped"]],
    resumeKeys: [],
  });
  store.recordGroup("scan-1", skipped, { runId: run });
  store.finishScanRun(run, { status: "stopped-manual" });
  const retry = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
  const group = completedGroup(sha === undefined ? {} : { sha256: sha });
  store.recordGroup(
    "scan-1",
    {
      ...group,
      resumeKeys: [resumeKey(group.scan.group, "oss:fio")],
    },
    { runId: retry },
  );
};

it.each(["current", "none", "other paths", "stale", "changed hash"])(
  "keeps verified sibling coverage for a flagged legacy row (%s)",
  (evidence) => {
    const store = legacyStore(evidence, true);
    const before = store.consolidatedFindings("scan-1");
    expect(before).toHaveLength(1);
    expect(store.files("scan-1")[0]?.verdict).toBe("flagged");
    expect(store.files("scan-1")[0]?.ossStates).toBeUndefined();
    const sha = evidence === "changed hash" ? "b".repeat(64) : undefined;
    stopAndRetry(store, sha);
    const row = store.files("scan-1")[0];
    expect(row?.ossStates?.get("fio")).toBe("checked");
    expect(row?.ossStates?.get("gitleaks")).toBe(evidence === "current" ? "checked" : undefined);
    if (sha === undefined) {
      expect(row?.verdict).toBe("flagged");
      expect(store.consolidatedFindings("scan-1")).toEqual(before);
    }
  },
);
