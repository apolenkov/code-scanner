import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as nodeSqlite from "node:sqlite";

import { openHistory, type OpenScanInput } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { createPortableHistory } from "./export-db.js";

const control = vi.hoisted(() => ({
  lostTransaction: false,
  stuckTransaction: false,
  exportBegun: false,
}));

// The destination's final "user_version; COMMIT" step fails after SQLite
// already dropped the transaction, so the follow-up ROLLBACK throws too.
const isLostTransactionCopy = (sql: string): boolean =>
  control.lostTransaction && sql.includes("user_version");

const isStuckTransactionBegin = (sql: string): boolean =>
  control.stuckTransaction && sql.endsWith("BEGIN");

const isForcedCopyFailure = (sql: string): boolean =>
  control.exportBegun && sql.includes("user_version");

const isForcedRollbackFailure = (sql: string): boolean => control.exportBegun && sql === "ROLLBACK";

const runInstrumentedExec = (sql: string, originalExec: (statement: string) => void): void => {
  if (isLostTransactionCopy(sql)) {
    originalExec("ROLLBACK");
    throw new Error("forced copy failure");
  }
  // Armed only once the export's own transaction has begun, so the
  // history store's setup and backup are untouched.
  if (isStuckTransactionBegin(sql)) {
    setField(control, "exportBegun", true);
  }
  if (isForcedCopyFailure(sql)) {
    throw new Error("forced copy failure");
  }
  if (isForcedRollbackFailure(sql)) {
    throw new Error("forced rollback failure");
  }
  originalExec(sql);
};

vi.mock("node:sqlite", async (importOriginal) => {
  const actual = await importOriginal<typeof nodeSqlite>();
  const testDatabaseSync = function testDatabaseSync(
    ...args: ConstructorParameters<typeof actual.DatabaseSync>
  ) {
    const instance = new actual.DatabaseSync(...args);
    const originalExec = instance.exec.bind(instance);
    Reflect.set(instance, "exec", (sql: string): void => {
      runInstrumentedExec(sql, originalExec);
    });
    return instance;
  };
  Reflect.setPrototypeOf(testDatabaseSync, actual.DatabaseSync);
  return { ...actual, DatabaseSync: testDatabaseSync };
});

const roots = createMutableArray<string>();

afterEach(() => {
  setField(control, "lostTransaction", false);
  setField(control, "stuckTransaction", false);
  setField(control, "exportBegun", false);
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true });
  });
});

const scanMetadata: Pick<OpenScanInput, "total" | "startedAt" | "request"> = {
  total: 1,
  startedAt: 1000,
  request: {
    v: 1,
    streams: ["agw"],
    judge: "off",
    maxFileBytes: 1_048_576,
    inputHashes: {
      internalDomains: "domain-hash",
      roster: "roster-hash",
      customSpecs: "custom-hash",
    },
    detectors: ["agw@1.0.0"],
  },
};

const createSubdirectory = (root: string, name: string): string => {
  const dir = join(root, name);
  mkdirSync(dir);
  return dir;
};

const exportSeededScan = async (arm: () => void): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), "codescan-export-db-"));
  roots.push(root);
  const staging = createSubdirectory(root, "staging");
  const scratch = createSubdirectory(root, "scratch");
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  store.openScan({
    id: "scan-1",
    targetDir: "/repo",
    headSha: "head-1",
    streams: ["agw"],
    configHash: "config-hash",
    reveal: false,
    ...scanMetadata,
  });
  store.close();
  arm();
  await createPortableHistory({
    scanId: "scan-1",
    stagingDir: staging,
    scratchDir: scratch,
    historyPath,
  });
};

describe("createPortableHistory", () => {
  it("reports the copy failure, not the ROLLBACK that followed it", async () => {
    await expect(
      exportSeededScan(() => {
        setField(control, "lostTransaction", true);
      }),
    ).rejects.toThrow("forced copy failure");
  });

  it("surfaces a failed ROLLBACK that leaves the transaction open", async () => {
    await expect(
      exportSeededScan(() => {
        setField(control, "stuckTransaction", true);
      }),
    ).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: "forced copy failure" }),
        expect.objectContaining({ message: "forced rollback failure" }),
      ],
    });
  });
});
