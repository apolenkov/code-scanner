import { describe, expect, it } from "vitest";

import { FIO_PATTERNS, FIO_STOPLIST, rosterKeysOf, scanTextForNames } from "../fio-rules.js";
import { createFioPool } from "./fio-pool.js";

const POOL_DATA = {
  patterns: FIO_PATTERNS,
  stoplist: FIO_STOPLIST,
  rosterKeys: rosterKeysOf("Петров Пётр Петрович"),
};

describe("createFioPool worker scanning", () => {
  it("worker result matches in-process scanTextForNames (parity)", async () => {
    const pool = createFioPool(2, POOL_DATA);
    try {
      const text = "Авторы: Петров П. П., Иван Смирнов\nОшибка сборки";
      const expected = scanTextForNames(text, {
        rosterKeys: new Set(POOL_DATA.rosterKeys),
      });
      const actual = await pool.scan(text);
      expect(actual).toEqual(expected);
      expect(actual.length).toBeGreaterThan(0);
      expect(actual.map((m) => m.confidence)).toContain("high");
    } finally {
      await pool.close();
    }
  });

  it("the queue handles more tasks than workers", async () => {
    const pool = createFioPool(1, POOL_DATA);
    try {
      const texts = Array.from({ length: 5 }, (_, index) => `Файл ${String(index)}: Сидоров С. С.`);
      const results = await Promise.all(texts.map((text) => pool.scan(text)));
      expect(results).toHaveLength(5);
      results.forEach((matches) => {
        expect(matches.map((m) => m.excerpt)).toContain("Сидоров С. С.");
      });
    } finally {
      await pool.close();
    }
  });
});

describe("createFioPool cancellation", () => {
  it("a pre-aborted signal rejects the task instead of dispatching it", async () => {
    const pool = createFioPool(1, POOL_DATA);
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(pool.scan("Иван Смирнов", controller.signal)).rejects.toThrow();
    } finally {
      await pool.close();
    }
  });

  it("the pool stays usable after an aborted task (respawn/recovery)", async () => {
    const pool = createFioPool(1, POOL_DATA);
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(pool.scan("Иван Смирнов", controller.signal)).rejects.toThrow();
      // A cancelled task must not poison the pool — the next dispatch runs.
      const matches = await pool.scan("Сидоров С. С.");
      expect(matches.map((m) => m.excerpt)).toContain("Сидоров С. С.");
    } finally {
      await pool.close();
    }
  });
});

describe("createFioPool shutdown", () => {
  it("after close() new scan() calls are rejected", async () => {
    const pool = createFioPool(1, POOL_DATA);
    await pool.close();
    await expect(pool.scan("Иван Смирнов")).rejects.toThrow();
  });

  it("close() is idempotent", async () => {
    const pool = createFioPool(2, POOL_DATA);
    await pool.close();
    await expect(pool.close()).resolves.toBeUndefined();
  });
});
