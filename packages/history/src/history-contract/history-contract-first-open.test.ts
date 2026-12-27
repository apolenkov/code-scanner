import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";

import { expect, it, vi } from "vitest";

import {
  type ChildHandle,
  dbPathIn,
  openStore,
  spawnHistoryChild,
  tempDir,
} from "../history-contract.fixture.js";

const CHILD_SOURCE = `
  import { openHistory } from './packages/history/src/index.ts';
  process.stdout.write('ready\\n');
  process.stdin.once('data', () => {
    const store = openHistory(process.env.CODESCAN_HISTORY_DB);
    process.stdout.write(String(store.schemaVersion()) + '\\n');
    store.close();
  });
`;

const observe = (handle: ChildHandle) => {
  const errors: string[] = [];
  handle.child.stderr.on("data", (chunk: Buffer) => errors.push(chunk.toString()));
  const exited = once(handle.child, "exit");
  const ready = once(handle.lines, "line");
  return { errors, exited, ready };
};

const openTogether = async (dbPath: string): Promise<void> => {
  const handles = [
    spawnHistoryChild(dbPath, CHILD_SOURCE),
    spawnHistoryChild(dbPath, CHILD_SOURCE),
  ];
  const observed = handles.map(observe);
  try {
    const ready = await Promise.all(observed.map((item) => item.ready));
    expect(ready).toEqual([["ready"], ["ready"]]);
    const versions = handles.map((handle) => once(handle.lines, "line"));
    handles.forEach((handle) => handle.child.stdin.end("open\n"));
    const exits = await Promise.all(observed.map((item) => item.exited));
    expect(exits, observed.flatMap((item) => item.errors).join("\n")).toEqual([
      [0, null],
      [0, null],
    ]);
    expect(await Promise.all(versions)).toEqual([["12"], ["12"]]);
    expect(openStore(dbPath).schemaVersion()).toBe(12);
  } finally {
    handles.forEach((handle) => {
      handle.child.kill();
      handle.lines.close();
    });
  }
};

it("opens a fresh history database concurrently in two processes", async () => {
  for (const dbPath of Array.from({ length: 4 }, () => dbPathIn(tempDir()))) {
    await openTogether(dbPath);
  }
}, 30_000);

const INITIALIZER_SOURCE = `
  import { DatabaseSync } from 'node:sqlite';
  import { openHistory } from './packages/history/src/index.ts';
  const path = process.env.CODESCAN_HISTORY_DB;
  const db = new DatabaseSync(path);
  db.exec('BEGIN IMMEDIATE');
  process.stdout.write('locked\\n');
  setTimeout(() => {
    db.exec('COMMIT');
    db.close();
    const store = openHistory(path);
    process.stdout.write(String(store.schemaVersion()) + '\\n');
    store.close();
  }, 400);
`;

it("waits on a second process initializing an unversioned history file", async () => {
  const dbPath = dbPathIn(tempDir());
  const handle = spawnHistoryChild(dbPath, INITIALIZER_SOURCE);
  const observed = observe(handle);
  try {
    expect(await observed.ready).toEqual(["locked"]);
    const version = once(handle.lines, "line");
    expect(openStore(dbPath).schemaVersion()).toBe(12);
    expect(await observed.exited, observed.errors.join("\n")).toEqual([0, null]);
    expect(await version).toEqual(["12"]);
  } finally {
    handle.child.kill();
    handle.lines.close();
  }
}, 10_000);

it("does not retry a non-busy WAL failure", () => {
  const original = Reflect.get(DatabaseSync.prototype, "exec");
  const attempts = vi.fn();
  const wrapped = new Proxy(original, {
    apply: (target, receiver, args: [sql: string]): void => {
      if (args[0] === "PRAGMA journal_mode = WAL") {
        attempts();
        Reflect.apply(target, receiver, ["SELECT * FROM absent_test_table"]);
      } else {
        Reflect.apply(target, receiver, args);
      }
    },
  });
  const execute = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(wrapped);
  try {
    expect(() => openStore(":memory:")).toThrow(/no such table/u);
    expect(attempts).toHaveBeenCalledTimes(1);
  } finally {
    execute.mockRestore();
  }
});
