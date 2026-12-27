import { DatabaseSync } from "node:sqlite";

import { resumeKey } from "@codescan/core";
import { expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  openStore,
  request,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";

// Emulate a writer that only saved the combined mark and left older keys
// in place, even after a later run of the same tool failed.
const legacyStore = (evidence: string) => {
  const path = dbPathIn(tempDir());
  const store = openStore(path);
  const group = completedGroup();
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
