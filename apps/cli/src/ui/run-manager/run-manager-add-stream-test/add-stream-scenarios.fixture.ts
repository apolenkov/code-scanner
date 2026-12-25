import { execFileSync } from "node:child_process";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { expect } from "vitest";

import type { MutableArray } from "../../../state/mutable-collections.js";
import { createRepo, GIT_COMMAND } from "../../../test-utils/ui/ui-run-manager.fixture.js";
import type { UiRunManager } from "../run-manager.js";

export interface PathDriftRepo {
  readonly historyPath: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly firstContent: string;
}

export const createPathDriftRepo = async (): Promise<PathDriftRepo> => {
  const { root, historyPath, repo, store } = await createRepo(["a.ts", "b.ts"]);
  const firstContent = "const shared = true;\n";
  await writeFile(join(repo, "a.ts"), firstContent);
  await writeFile(join(repo, "b.ts"), "const separate = true;\n");
  execFileSync(GIT_COMMAND, ["add", "a.ts", "b.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "distinct files"], {
    cwd: repo,
  });
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
  );
  return { historyPath, repo, store, firstContent };
};

export const pathSetSignatures = (pathSets: MutableArray<string[]>): string[] =>
  pathSets
    .map((paths) => paths.toSorted((a, b) => a.localeCompare(b)).join(","))
    .toSorted((a, b) => a.localeCompare(b));

export const resumeOssScan = async (
  manager: UiRunManager,
  repo: string,
  id: string,
): Promise<void> => {
  await manager.start({
    targetDir: repo,
    streams: ["oss"],
    resumeFrom: id,
    acknowledgeDrift: true,
  });
};

export const hasJoinedShaFinding = (store: HistoryStore, id: string): boolean =>
  store
    .consolidatedFindings(id)
    .some(
      (finding) =>
        finding.kind === "internal-domain" &&
        finding.paths.includes("a.ts") &&
        finding.paths.includes("b.ts"),
    );

export interface ReadPhaseExclusionRepo {
  readonly root: string;
  readonly historyPath: string;
  readonly repo: string;
  readonly store: HistoryStore;
}

export const createReadPhaseExclusionRepo = async (): Promise<ReadPhaseExclusionRepo> => {
  const { root, historyPath, repo, store } = await createRepo();
  // A NUL byte makes blob.bin a binary pseudo-group; link.ts is a
  // tracked symlink cut before any detector. Committed, so the
  // stream added later sees no drift.
  await writeFile(join(repo, "blob.bin"), Buffer.from("P\0Q"));
  await symlink("source.ts", join(repo, "link.ts"));
  execFileSync(GIT_COMMAND, ["add", "blob.bin", "link.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "exclusions"], {
    cwd: repo,
  });
  return { root, historyPath, repo, store };
};

export interface ReadPhaseExcludedState {
  readonly piStatus: string;
  readonly piReason: string;
}

export const expectReadPhaseExcludedRows = (
  store: HistoryStore,
  id: string,
  excluded: ReadPhaseExcludedState,
): void => {
  expect(store.files(id).filter(({ path }) => path !== "source.ts")).toEqual([
    expect.objectContaining({
      path: "blob.bin",
      skipReason: "binary",
      ...excluded,
    }),
    expect.objectContaining({
      path: "link.ts",
      skipReason: "symlink",
      ...excluded,
    }),
  ]);
};
