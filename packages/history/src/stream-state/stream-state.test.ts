// Stream state: skipped streams persist in scans.stream_state_json and survive
// reopenScan (unlike progress_json).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import type { HistoryStore, OpenScanInput } from "../history-contract/history-store.js";
import { openHistory } from "../open-history/open-history.js";
import { decodeStreamState, encodeStreamState } from "./stream-state-json.js";

const openStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
  onTestFinished(() => {
    store.close();
  });
  return store;
};

const scanInput = (id: string): OpenScanInput => ({
  id,
  targetDir: "/repo",
  streams: ["oss", "pi"],
  configHash: "cfg",
  reveal: false,
  total: 0,
  startedAt: 1000,
});

const roundTripTest = (): void => {
  it("round-trips skipped streams and clears on empty", () => {
    const store = openStore(":memory:");
    store.openScan(scanInput("s1"));
    expect(store.getScan("s1")?.streamState).toBeUndefined();
    store.setStreamSkipped("s1", ["pi"]);
    expect(store.getScan("s1")?.streamState).toEqual({ skipped: ["pi"] });
    store.setStreamSkipped("s1", []);
    expect(store.getScan("s1")?.streamState).toBeUndefined();
  });
};

const reopenTest = (): void => {
  it("survives reopenScan while progress is cleared", () => {
    const store = openStore(":memory:");
    store.openScan(scanInput("s1"));
    store.setStreamSkipped("s1", ["pi"]);
    store.resumeScan("s1", { startedAt: 2000 });
    expect(store.getScan("s1")?.streamState).toEqual({ skipped: ["pi"] });
    expect(store.getScan("s1")?.progress).toBeUndefined();
  });
};

const unknownScanTest = (): void => {
  it("rejects an unknown scan", () => {
    const store = openStore(":memory:");
    expect(() => {
      store.setStreamSkipped("missing", ["pi"]);
    }).toThrow(/unknown/);
  });
};

const reopenedDatabaseTest = (): void => {
  it("keeps skipped streams across a reopen of the database", () => {
    const tmp = mkdtempSync(join(tmpdir(), "code-scanner-stream-state-"));
    onTestFinished(() => {
      rmSync(tmp, { recursive: true, force: true });
    });
    const dbPath = join(tmp, "history.db");
    const first = openHistory(dbPath);
    first.openScan(scanInput("s1"));
    first.setStreamSkipped("s1", ["oss"]);
    first.close();
    expect(openStore(dbPath).getScan("s1")?.streamState).toEqual({
      skipped: ["oss"],
    });
  });
};

const decodeTest = (): void => {
  it("decodes NULL as absent and ignores unknown keys", () => {
    expect(decodeStreamState(null, "scans")).toBeUndefined();
    expect(decodeStreamState(JSON.stringify({ skipped: ["pi"], future: [1] }), "scans")).toEqual({
      skipped: ["pi"],
    });
  });
};

const malformedTest = (): void => {
  it("rejects malformed values", () => {
    [
      JSON.stringify({ skipped: "pi" }),
      JSON.stringify({ skipped: [1] }),
      JSON.stringify({ skipped: [""] }),
      JSON.stringify(["pi"]),
    ].forEach((raw) => {
      expect(() => decodeStreamState(raw, "scans")).toThrow(/stream_state/);
    });
    expect(() => decodeStreamState("not-json", "scans")).toThrow();
  });
};

const emptyTest = (): void => {
  it("encodes empty as NULL", () => {
    expect(encodeStreamState({ skipped: [] })).toBeNull();
    expect(encodeStreamState({ skipped: ["pi", "pi"] })).toBe(JSON.stringify({ skipped: ["pi"] }));
  });
};

describe("stream state", () => {
  roundTripTest();
  reopenTest();
  unknownScanTest();
  reopenedDatabaseTest();
});

describe("stream state codec", () => {
  decodeTest();
  malformedTest();
  emptyTest();
});
