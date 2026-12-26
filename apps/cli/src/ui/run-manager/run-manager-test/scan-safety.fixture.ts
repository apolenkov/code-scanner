import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";
import { expect, vi } from "vitest";

import { createMutableArray, type MutableArray } from "../../../state/mutable-collections.js";
import { createRepo, GIT_COMMAND } from "../../../test-utils/ui/ui-run-manager.fixture.js";
import {
  createUiRunManager,
  type UiRunManager,
} from "../../../test-utils/ui/ui-run-manager-runtime.fixture.js";
import { baseManagerOptions, recordingDetectorBuilder } from "./scan-history.fixture.js";

export const EXTERNAL_CONTENT = "EXTERNAL_CONTENT_MUST_NOT_BE_READ";

export interface ParentSymlinkScan {
  readonly manager: UiRunManager;
  readonly store: HistoryStore;
  readonly repo: string;
  readonly outside: string;
  readonly receivedText: MutableArray<string>;
  readonly id: string;
}

export const startParentSymlinkScan = async (): Promise<ParentSymlinkScan> => {
  const { historyPath, repo, root, store } = await createRepo();
  await mkdir(join(repo, "nested"));
  await writeFile(join(repo, "nested", "safe.ts"), "const safe = true;\n");
  execFileSync(GIT_COMMAND, ["add", "nested/safe.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "nested fixture"], {
    cwd: repo,
  });
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "safe.ts"), EXTERNAL_CONTENT);
  const receivedText = createMutableArray<string>();
  const manager = createUiRunManager({
    ...baseManagerOptions(store, historyPath),
    buildDetectors: recordingDetectorBuilder(receivedText),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  return { manager, store, repo, outside, receivedText, id };
};

export const prepareDriftedScan = async (): Promise<{
  readonly store: HistoryStore;
  readonly scan: ScanRecord;
}> => {
  const { historyPath, repo, store } = await createRepo();
  const manager = createUiRunManager(baseManagerOptions(store, historyPath));
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  await writeFile(join(repo, "source.ts"), "const changed = true;\n");
  await writeFile(join(repo, "added.ts"), "const added = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
  const scan = store.getScan(id);
  if (scan === undefined) throw new Error("expected the scan record");
  return { store, scan };
};
