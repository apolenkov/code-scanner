// Stream state: skipped streams persist in scans.stream_state_json and survive
// reopenScan (unlike progress_json).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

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

  it("keeps skipped streams across a reopen of the database", () => {
    const tmp = mkdtempSync(join(tmpdir(), "code-scanner-stream-state-"));
    dirs.push(tmp);
    const dbPath = join(tmp, "history.db");
    const first = openHistory(dbPath);
    try {
      first.openScan(scanInput("s1"));
      first.setStreamSkipped("s1", ["oss"]);
    } finally {
      first.close();
    }
    expect(openStore(dbPath).getScan("s1")?.streamState).toEqual({
      skipped: ["oss"],
    });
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
