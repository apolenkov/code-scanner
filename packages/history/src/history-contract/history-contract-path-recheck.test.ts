import { type Finding, resumeKey } from "@codescan/core";
import { expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";

const pathGroup = (path: string, findings: readonly Finding[], completed = true) => {
  const group = completedGroup({
    paths: [path],
    sha256: "",
    skippedReason: "binary",
    findings,
    resumeKeys: [],
    perStream: [["oss", completed ? "checked" : "error"]],
  });
  return {
    ...group,
    resumeKeys: completed ? [resumeKey(group.scan.group, "oss:gitleaks")] : [],
  };
};

const firstPath = "sample-a.bin";
const secondPath = "sample-b.bin";
const firstFinding = finding({
  id: "synthetic-a",
  paths: [firstPath],
  engines: ["gitleaks"],
  excerpt: "Masked sample",
});
const secondFinding = finding({
  id: "synthetic-b",
  paths: [secondPath],
  engines: ["gitleaks"],
  excerpt: "Masked sample",
});

it("a clean path-only recheck supersedes only the completed path and stream", () => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  store.recordGroup("scan-1", pathGroup(firstPath, [firstFinding]));
  store.recordGroup("scan-1", pathGroup(secondPath, [secondFinding]));
  store.recordGroup("scan-1", pathGroup(firstPath, []));

  expect(store.consolidatedFindings("scan-1")).toEqual([secondFinding]);
  expect(store.consolidatedFiles("scan-1")).toEqual([
    expect.objectContaining({
      path: firstPath,
      verdict: "skipped",
      skipReason: "binary",
      findingIds: [],
    }),
    expect.objectContaining({
      path: secondPath,
      verdict: "flagged",
      findingIds: [secondFinding.id],
    }),
  ]);
  expect(store.findings("scan-1")).toEqual([firstFinding, secondFinding]);
});

it("an incomplete path-only recheck does not supersede the earlier finding", () => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  store.recordGroup("scan-1", pathGroup(firstPath, [firstFinding]));
  store.recordGroup("scan-1", pathGroup(firstPath, [], false));
  expect(store.consolidatedFindings("scan-1")).toEqual([firstFinding]);
});
