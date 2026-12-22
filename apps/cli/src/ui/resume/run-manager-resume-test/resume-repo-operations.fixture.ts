import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openHistory } from "@codescan/history";

import { CLOCK, LEASE_MS } from "../../../test-utils/async-fixture/test-values.fixture.js";
import { GIT_COMMAND, resources } from "../../../test-utils/ui-api/ui-run-manager.fixture.js";

export const writeDriftedWorktree = async (repo: string): Promise<void> => {
  await writeFile(join(repo, "source.ts"), "const changed = true;\n");
  await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
};

export const stageAddedFile = async (repo: string): Promise<void> => {
  await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
};

export const commitExtraTrackedFile = async (repo: string): Promise<void> => {
  await writeFile(join(repo, "zz-last.ts"), "const last = true;\n");
  execFileSync(GIT_COMMAND, ["add", "zz-last.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "fixture2"], { cwd: repo });
};

export const ageStoredPiFingerprint = (historyPath: string, id: string): void => {
  const raw = new DatabaseSync(historyPath);
  raw
    .prepare(
      "UPDATE scans SET config_hash = 'old-hash', request_json = json_set(request_json, '$.piMode', 'full', '$.piTriageThreshold', 0.5) WHERE id = ?",
    )
    .run(id);
  raw.close();
};

export const holdStaleRunLease = (historyPath: string, id: string): void => {
  const dead = openHistory(historyPath, { now: () => CLOCK.started });
  resources.stores.push(dead);
  const deadToken = dead.acquireRun(id, "dead-owner", LEASE_MS);
  if (deadToken === undefined) throw new Error("expected the run lease");
  dead.resumeScan(id, { owner: deadToken });
};

export const holdLiveRunLease = (historyPath: string, id: string): void => {
  const live = openHistory(historyPath);
  resources.stores.push(live);
  const liveToken = live.acquireRun(id, "live-owner", LEASE_MS);
  if (liveToken === undefined) throw new Error("expected the run lease");
  live.resumeScan(id, { owner: liveToken });
};
