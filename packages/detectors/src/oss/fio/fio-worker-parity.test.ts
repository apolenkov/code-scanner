import { afterAll, describe, expect, it } from "vitest";

import { createFioPool } from "./fio-pool.js";
import {
  FIO_PATTERNS,
  FIO_STOPLIST,
  rosterKeysOf,
  scanNamesWithRules,
  scanTextForNames,
} from "./fio-rules.js";

// Every case runs the same text through the worker
// pool and through scanTextForNames and demands identical output, plus an
// explicit expectation so a shared regression cannot pass as "parity".

const ROSTER_KEYS = [
  ...rosterKeysOf(["Петров", " Пётр", " Петрович"].join("")),
  ...rosterKeysOf(["Смирнова", " Анна", " Павловна"].join("")),
  ...rosterKeysOf(["Белов", " Александр", " Павлович"].join("")),
];

type Expected = readonly (readonly [excerpt: string, confidence: string])[];

interface ParityCase {
  readonly name: string;
  readonly text: string;
  readonly expected: Expected;
}

const CASES: readonly ParityCase[] = [
  {
    name: "initials only, no surname → nothing",
    text: "А. Б.\nВ.",
    expected: [],
  },
  {
    name: "surname shorter than three letters is not a name",
    text: "Ли А. Б.\nА. Б. Ли\nЯн Ли",
    expected: [],
  },
  {
    name: "nameInitial: 'Name Surname' takes the first letter of the name → roster hit",
    text: "Пётр Петров",
    expected: [["Пётр Петров", "high"]],
  },
  {
    name: "nameInitial: another first letter misses the roster",
    text: "Иван Петров",
    expected: [["Иван Петров", "low"]],
  },
  {
    name: "explicit initials replace the nameInitial",
    text: "Петров П. П.",
    expected: [["Петров П. П.", "high"]],
  },
  {
    name: "a single initial keyed against the 'surname|first letter' roster key",
    text: "Петров П.",
    expected: [["Петров П.", "high"]],
  },
  {
    name: "initials are compared in sorted order",
    text: "Белов П. А.; П. А. Белов; А. П. Белов",
    expected: [
      ["Белов П. А.", "high"],
      ["П. А. Белов", "high"],
      ["А. П. Белов", "high"],
    ],
  },
  {
    name: "hyphenated surname",
    text: "Смирнова-Волкова А.",
    expected: [["Смирнова-Волкова А.", "low"]],
  },
  {
    name: "stoplisted word discards the whole match",
    text: "Ошибка сборки\nВерсия Лицензия\nTODO Файл",
    expected: [],
  },
  {
    name: "stoplist is case-insensitive: a capitalized stop word is dropped",
    text: "Версия Иванова",
    expected: [],
  },
  {
    name: "a stoplisted neighbour in a chain drops only its own pair",
    text: "Файл Иван Смирнов",
    expected: [["Иван Смирнов", "low"]],
  },
  {
    name: "overlapping chain keeps both distinct spans",
    text: "Автор Иван Смирнов",
    expected: [
      ["Автор Иван", "low"],
      ["Иван Смирнов", "low"],
    ],
  },
  {
    name: "patterns run in order: SURNAME_INITIALS, INITIALS_SURNAME, NAME_SURNAME",
    text: "Сидоров С. С.; С. С. Сидоров; Сергей Сидоров",
    expected: [
      ["Сидоров С. С.", "low"],
      ["С. С. Сидоров", "low"],
      ["Сергей Сидоров", "low"],
    ],
  },
  {
    name: "latin boundary: a name glued to a latin word is not matched",
    text: "xИван Смирнов",
    expected: [],
  },
];

const pool = createFioPool(1, {
  patterns: FIO_PATTERNS,
  stoplist: FIO_STOPLIST,
  rosterKeys: ROSTER_KEYS,
});

afterAll(async () => {
  await pool.close();
});

const fioParityTest1 = (): void => {
  it.each(CASES)("$name", async ({ text, expected }) => {
    const inProcess = scanTextForNames(text, {
      rosterKeys: new Set(ROSTER_KEYS),
    });
    const fromWorker = await pool.scan(text);
    expect(fromWorker).toEqual(inProcess);
    expect(fromWorker.map((m) => [m.excerpt, m.confidence])).toEqual(expected);
  });
};

const fioParityTest2 = (): void => {
  it("reports the same 1-based lines for names on later lines and across a line break", async () => {
    const text = "первая\nвторая\nАвтор: Иван\nСмирнов";
    const inProcess = scanTextForNames(text, {
      rosterKeys: new Set(ROSTER_KEYS),
    });
    const fromWorker = await pool.scan(text);
    expect(fromWorker).toEqual(inProcess);
    const [match] = fromWorker;
    expect(match).toMatchObject({
      excerpt: "Иван\nСмирнов",
      startLine: 3,
      endLine: 4,
    });
  });
};

const fioParityTest3 = (): void => {
  it("an empty roster yields only low confidence in both implementations", async () => {
    const emptyPool = createFioPool(1, {
      patterns: FIO_PATTERNS,
      stoplist: FIO_STOPLIST,
      rosterKeys: [],
    });
    try {
      const text = "Петров П. П.";
      const fromWorker = await emptyPool.scan(text);
      expect(fromWorker).toEqual(scanTextForNames(text));
      expect(fromWorker.map((m) => m.confidence)).toEqual(["low"]);
    } finally {
      await emptyPool.close();
    }
  });
};

describe("fio worker ↔ fio-rules parity", () => {
  fioParityTest1();
  fioParityTest2();
  fioParityTest3();
});

it("shares injected rule data, including duplicate spans and stoplist, with a real worker", async () => {
  const pattern = { source: String.raw`(Тестокод М\.)`, flags: "gu" };
  const patterns = [pattern, pattern];
  const rosterKeys = ["тестокод|м"];
  const custom = createFioPool(1, { patterns, stoplist: [], rosterKeys });
  try {
    const text = "строка\nТестокод М.";
    const expected = scanNamesWithRules(text, {
      patterns,
      stoplist: new Set(),
      rosterKeys: new Set(rosterKeys),
    });
    expect(await custom.scan(text)).toEqual(expected);
    expect(expected).toEqual([
      { excerpt: "Тестокод М.", startLine: 2, endLine: 2, confidence: "high" },
    ]);
    expect(scanNamesWithRules(text, { patterns, stoplist: new Set(["тестокод"]) })).toEqual([]);
  } finally {
    await custom.close();
  }
});
