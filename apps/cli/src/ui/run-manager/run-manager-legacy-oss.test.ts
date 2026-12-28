import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { DetectorResult, OssTool } from "@codescan/core";
import { afterEach, expect, it, vi } from "vitest";

import { createMutableArray } from "../../state/mutable-collections.js";
import {
  cleanupRuns,
  createRepo,
  env,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui/ui-run-manager.fixture.js";
import { createUiRunManager } from "../../test-utils/ui-run-manager-runtime.fixture.js";
import { uiReadStoreFrom } from "../read/read.js";
import { coveredFiles } from "../read/read-tools.js";

afterEach(cleanupRuns);

const originalResult: DetectorResult = {
  status: "ok",
  findings: [
    {
      kind: "credential-secret",
      engine: "gitleaks",
      excerpt: "synthetic-marker",
      confidence: "high",
      detectorVersion: "oss@test-v1",
      span: { startLine: 1, endLine: 1 },
    },
  ],
};

const holdUntilStopped = (signal: AbortSignal): Promise<DetectorResult> =>
  new Promise((resolve) => {
    const stopped = (): void => {
      resolve({ status: "error", code: "stop-observed" });
    };
    if (signal.aborted) stopped();
    else signal.addEventListener("abort", stopped, { once: true });
  });

const emulateLegacyRow = (historyPath: string): void => {
  const db = new DatabaseSync(historyPath);
  try {
    db.exec("UPDATE files SET oss_states_json = NULL");
  } finally {
    db.close();
  }
};

interface Fixture {
  readonly source: Awaited<ReturnType<typeof createRepo>>;
  readonly manager: ReturnType<typeof createUiRunManager>;
  readonly calls: readonly OssTool[];
}

const failedAgw = (): Promise<DetectorResult> =>
  Promise.resolve({ status: "error", code: "agw-auth" });

const makeFixture = async (): Promise<Fixture> => {
  const source = await createRepo();
  const calls = createMutableArray<OssTool>();
  const manager = createUiRunManager({
    store: source.store,
    historyPath: source.historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    retryAttempts: 0,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: "oss@test-v1",
        scan: ({ signal }) => {
          if (id === "agw") return failedAgw();
          const tool = input.ossTools?.[0];
          if (tool === undefined) throw new Error("expected a selected tool");
          calls.push(tool);
          if (tool === "gitleaks") return Promise.resolve(originalResult);
          return calls.filter((call) => call === "fio").length === 1
            ? holdUntilStopped(signal)
            : Promise.resolve({ status: "ok", findings: [] });
        },
      })),
      close: () => Promise.resolve(),
    }),
  });
  return { source, manager, calls };
};

const waitForStatus = (fixture: Fixture, id: string, status: string): Promise<void> =>
  vi.waitFor(() => {
    expect(fixture.source.store.lockState(id)).toBeUndefined();
    expect(fixture.source.store.scanRuns(id).at(-1)?.status).toBe(status);
  });

const covered = ({ source }: Fixture, id: string) => {
  const record = source.store.getScan(id);
  if (record === undefined) throw new Error("missing scan");
  return coveredFiles(uiReadStoreFrom(source.store), record, source.store.scanRuns(id));
};

const startLegacyScan = async (fixture: Fixture, withError = false): Promise<string> => {
  const { source, manager } = fixture;
  const { id } = await manager.start({
    targetDir: source.repo,
    streams: withError ? ["oss", "agw"] : ["oss"],
    ossTools: ["gitleaks"],
  });
  await waitForStatus(fixture, id, "completed");
  emulateLegacyRow(source.historyPath);
  const [row] = source.store.files(id);
  if (row === undefined) throw new Error("missing original row");
  expect(row.verdict).toBe(withError ? "error" : "flagged");
  expect(row.ossStates).toBeUndefined();
  expect(source.store.completedKeys(id)).toContain(`${row.sha256}|oss:gitleaks`);
  return id;
};

const stopAndRetryFio = async (
  fixture: Fixture,
  id: string,
  acknowledgeDrift = false,
): Promise<void> => {
  const { manager, calls } = fixture;
  await manager.addStream(id, { detectorId: "oss", ossTools: ["fio"], acknowledgeDrift });
  await vi.waitFor(() => {
    expect(calls).toEqual(["gitleaks", "fio"]);
  });
  await manager.stop(id);
  await waitForStatus(fixture, id, "stopped-manual");
  await manager.retryStream(id, { detectorId: "oss", ossTools: ["fio"], acknowledgeDrift });
  await waitForStatus(fixture, id, "completed");
};

it(
  "keeps a flagged legacy tool checked when an added tool stops and retries",
  async () => {
    const fixture = await makeFixture();
    try {
      const { source } = fixture;
      const id = await startLegacyScan(fixture);
      const before = source.store.consolidatedFindings(id);
      expect(before).toHaveLength(1);
      await stopAndRetryFio(fixture, id);
      expect(fixture.calls).toEqual(["gitleaks", "fio", "fio"]);
      expect(source.store.consolidatedFindings(id)).toEqual(before);
      expect(covered(fixture, id)).toEqual([
        expect.objectContaining({
          path: "source.ts",
          verdict: "flagged",
          tools: { gitleaks: "checked", fio: "checked" },
        }),
      ]);
      expect(covered(fixture, id)[0]?.streams.get("oss")).toBe("checked");
    } finally {
      await fixture.manager.shutdown();
    }
  },
  REAL_SCAN_TIMEOUT_MS,
);

const removeWitness = (historyPath: string): void => {
  const db = new DatabaseSync(historyPath);
  try {
    db.exec("DELETE FROM groups_done");
  } finally {
    db.close();
  }
};

const changeEvidence = async (fixture: Fixture, evidence: string): Promise<void> => {
  if (evidence === "missing") removeWitness(fixture.source.historyPath);
  else await writeFile(join(fixture.source.repo, "source.ts"), "const safe = false;\n");
};

it.each([
  { evidence: "missing", verdict: "flagged" },
  { evidence: "changed hash", verdict: "skipped" },
])(
  "does not certify the sibling when its witness is $evidence",
  async ({ evidence, verdict }) => {
    const fixture = await makeFixture();
    try {
      const id = await startLegacyScan(fixture);
      await changeEvidence(fixture, evidence);
      await stopAndRetryFio(fixture, id, evidence === "changed hash");
      expect(fixture.calls).toEqual(["gitleaks", "fio", "fio"]);
      expect(covered(fixture, id)).toEqual([
        expect.objectContaining({
          path: "source.ts",
          verdict,
          tools: { gitleaks: "waiting", fio: "checked" },
        }),
      ]);
      expect(covered(fixture, id)[0]?.streams.get("oss")).toBe("skipped");
    } finally {
      await fixture.manager.shutdown();
    }
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "keeps an unrelated legacy stream error and checked OSS witness through Stop and Retry",
  async () => {
    const fixture = await makeFixture();
    try {
      const { source } = fixture;
      const id = await startLegacyScan(fixture, true);
      const before = source.store.consolidatedFindings(id);
      expect(before).toHaveLength(1);
      await stopAndRetryFio(fixture, id);
      expect(fixture.calls).toEqual(["gitleaks", "fio", "fio"]);
      expect(source.store.consolidatedFindings(id)).toEqual(before);
      expect(covered(fixture, id)).toEqual([
        expect.objectContaining({
          path: "source.ts",
          verdict: "error",
          errorCode: "agw-auth",
          tools: { gitleaks: "checked", fio: "checked" },
        }),
      ]);
      const row = covered(fixture, id)[0];
      expect(row?.streams.get("oss")).toBe("checked");
      expect(row?.streams.get("agw")).toBe("error");
    } finally {
      await fixture.manager.shutdown();
    }
  },
  REAL_SCAN_TIMEOUT_MS,
);
