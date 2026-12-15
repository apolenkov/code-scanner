import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMutableArray } from "../lifecycle/mutable-collections.js";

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
  const actual = await importOriginal<typeof import("node:sqlite")>();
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

import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { createPortableHistory } from "./export-db.js";

const roots = createMutableArray<string>();

afterEach(() => {
  setField(control, "lostTransaction", false);
  setField(control, "stuckTransaction", false);
  setField(control, "exportBegun", false);
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true });
  });
});

const exportSeededScan = async (arm: () => void): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), "codescan-export-db-"));
  roots.push(root);
  const [staging, scratch] = ["staging", "scratch"].map((name) => {
    return splitStep0002(root, name);
  });
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  store.openScan({
    id: "scan-1",
    targetDir: "/repo",
    headSha: "head-1",
    streams: ["agw"],
    configHash: "config-hash",
    reveal: false,
    ...splitObject0001(),
  });
  await splitStep0018({ store, arm, staging, scratch, historyPath });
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

interface SplitStep0001Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  store.close();
  arm();
  await createPortableHistory({
    scanId: "scan-1",
    stagingDir: staging ?? "",
    scratchDir: scratch ?? "",
    historyPath: historyPath,
  });
}

function splitStep0002(root: string, name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  return dir;
}

interface SplitStep0003Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0001({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0004Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0003({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0005Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0004({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0006Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0005({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0007Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0006({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0008Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0007({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0009Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0008({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0010Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0009({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0011Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0010({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0012Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0011({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0013Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0012({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0014Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0014(splitContext: SplitStep0014Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0013({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0015Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0014({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0016Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0015({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0017Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0016({ store, arm, staging, scratch, historyPath });
}

interface SplitStep0018Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly arm: () => void;
  readonly staging: string | undefined;
  readonly scratch: string | undefined;
  readonly historyPath: string;
}
async function splitStep0018(splitContext: SplitStep0018Context): Promise<void> {
  const { store, arm, staging, scratch, historyPath } = splitContext;
  await splitStep0017({ store, arm, staging, scratch, historyPath });
}

type SplitObject0001Type = Pick<
  import("@codescan/history").OpenScanInput,
  "total" | "startedAt" | "request"
>;
function splitObject0001(): SplitObject0001Type {
  return {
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
}
