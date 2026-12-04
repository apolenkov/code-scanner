import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

const control = vi.hoisted(() => ({
  lostTransaction: false,
  stuckTransaction: false,
  exportBegun: false,
}));

// The destination's final "user_version; COMMIT" step fails after SQLite
// already dropped the transaction, so the follow-up ROLLBACK throws too.
vi.mock("node:sqlite", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:sqlite")>();
  class TestDatabaseSync extends actual.DatabaseSync {
    override exec(sql: string): void {
      if (control.lostTransaction && sql.includes("user_version")) {
        super.exec("ROLLBACK");
        throw new Error("forced copy failure");
      }
      // Armed only once the export's own transaction has begun, so the
      // history store's setup and backup are untouched.
      if (control.stuckTransaction && sql.endsWith("BEGIN")) {
        control.exportBegun = true;
      }
      if (control.exportBegun && sql.includes("user_version")) {
        throw new Error("forced copy failure");
      }
      if (control.exportBegun && sql === "ROLLBACK") {
        throw new Error("forced rollback failure");
      }
      super.exec(sql);
    }
  }
  return { ...actual, DatabaseSync: TestDatabaseSync };
});

import { createPortableHistory } from "./ui-export-db.js";

const roots: string[] = [];

afterEach(() => {
  control.lostTransaction = false;
  control.stuckTransaction = false;
  control.exportBegun = false;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

const exportSeededScan = async (arm: () => void): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), "codescan-export-db-"));
  roots.push(root);
  const [staging, scratch] = ["staging", "scratch"].map((name) => {
    const dir = join(root, name);
    mkdirSync(dir);
    return dir;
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
  });
  store.close();
  arm();
  await createPortableHistory(
    "scan-1",
    staging ?? "",
    scratch ?? "",
    historyPath,
  );
};

describe("createPortableHistory", () => {
  it("reports the copy failure, not the ROLLBACK that followed it", async () => {
    await expect(
      exportSeededScan(() => {
        control.lostTransaction = true;
      }),
    ).rejects.toThrow("forced copy failure");
  });

  it("surfaces a failed ROLLBACK that leaves the transaction open", async () => {
    await expect(
      exportSeededScan(() => {
        control.stuckTransaction = true;
      }),
    ).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: "forced copy failure" }),
        expect.objectContaining({ message: "forced rollback failure" }),
      ],
    });
  });
});
