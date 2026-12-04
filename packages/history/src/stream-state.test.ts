// v10 stream state: skipped streams persist in scans.stream_state_json,
// survive reopenScan (unlike progress_json), and migrate from v9.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { migrateHistorySchema } from "./history-schema.js";
import type { HistoryStore } from "./history-store.js";
import { openHistory } from "./open-history.js";
import { decodeStreamState, encodeStreamState } from "./stream-state-json.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];

const openStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
  stores.push(store);
  return store;
};

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const scanInput = (id: string) => ({
  id,
  targetDir: "/repo",
  streams: ["oss", "pi"] as const,
  configHash: "cfg",
  reveal: false,
  total: 0,
  startedAt: 1000,
});

describe("stream state", () => {
  it("round-trips skipped streams and clears on empty", () => {
    const store = openStore(":memory:");
    store.openScan(scanInput("s1"));
    expect(store.getScan("s1")?.streamState).toBeUndefined();
    store.setStreamSkipped("s1", ["pi"]);
    expect(store.getScan("s1")?.streamState).toEqual({ skipped: ["pi"] });
    store.setStreamSkipped("s1", []);
    expect(store.getScan("s1")?.streamState).toBeUndefined();
  });

  it("survives reopenScan while progress is cleared", () => {
    const store = openStore(":memory:");
    store.openScan(scanInput("s1"));
    store.setStreamSkipped("s1", ["pi"]);
    store.resumeScan("s1", { startedAt: 2000 });
    expect(store.getScan("s1")?.streamState).toEqual({ skipped: ["pi"] });
    expect(store.getScan("s1")?.progress).toBeUndefined();
  });

  it("rejects an unknown scan", () => {
    const store = openStore(":memory:");
    expect(() => store.setStreamSkipped("missing", ["pi"])).toThrow(/unknown/);
  });

  it("migrates v9 to v10 keeping rows", () => {
    const tmp = mkdtempSync(join(tmpdir(), "code-scanner-stream-state-"));
    dirs.push(tmp);
    const dbPath = join(tmp, "history.db");
    const seed = new DatabaseSync(dbPath);
    try {
      migrateHistorySchema(seed, 9);
      seed.exec(
        `INSERT INTO scans (id, target_dir, started_at, status,
            streams_json, config_hash, reveal, progress_done, progress_total)
         VALUES ('s9', '/repo', 1000, 'completed',
            '[\"oss\"]', 'cfg', 0, 1, 1)`,
      );
      seed.exec("PRAGMA user_version = 9");
    } finally {
      seed.close();
    }
    const version = new DatabaseSync(dbPath, { readOnly: true });
    try {
      expect(version.prepare("PRAGMA user_version").get()).toEqual({
        user_version: 9,
      });
    } finally {
      version.close();
    }
    const store = openStore(dbPath);
    expect(store.getScan("s9")?.status).toBe("completed");
    expect(store.getScan("s9")?.streamState).toBeUndefined();
    store.setStreamSkipped("s9", ["oss"]);
    expect(store.getScan("s9")?.streamState).toEqual({ skipped: ["oss"] });
  });
});

describe("stream state codec", () => {
  it("decodes NULL as absent and ignores unknown keys", () => {
    expect(decodeStreamState(null, "scans")).toBeUndefined();
    expect(
      decodeStreamState(
        JSON.stringify({ skipped: ["pi"], future: [1] }),
        "scans",
      ),
    ).toEqual({ skipped: ["pi"] });
  });

  it("rejects malformed values", () => {
    for (const raw of [
      JSON.stringify({ skipped: "pi" }),
      JSON.stringify({ skipped: [1] }),
      JSON.stringify({ skipped: [""] }),
      JSON.stringify(["pi"]),
    ]) {
      expect(() => decodeStreamState(raw, "scans")).toThrow(/stream_state/);
    }
    expect(() => decodeStreamState("not-json", "scans")).toThrow();
  });

  it("encodes empty as NULL", () => {
    expect(encodeStreamState({ skipped: [] })).toBeNull();
    expect(encodeStreamState({ skipped: ["pi", "pi"] })).toBe(
      JSON.stringify({ skipped: ["pi"] }),
    );
  });
});
