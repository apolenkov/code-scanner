import { describe, expect, it } from "vitest";

import { candidateKey, FIO_STOPLIST, rosterKeysOf, scanTextForNames } from "./fio-rules.js";

const excerpts = (text: string): readonly string[] =>
  scanTextForNames(text).map((match) => match.excerpt);

// The stoplist content is the behaviour contract: a dropped entry silently
// widens detection, an added one silently hides names — drift fails this
// literal, not a scan.
const APPROVED_STOPLIST = [
  "версия",
  "ошибка",
  "файл",
  "модуль",
  "пакет",
  "сборка",
  "релиз",
  "лицензия",
  "пример",
  "внимание",
  "примечание",
  "авторские",
  "права",
  "apache",
  "license",
  "copyright",
  "node",
  "git",
  "pull",
  "request",
  "merge",
  "type",
  "error",
  "warning",
  "info",
  "debug",
  "public",
  "private",
  "internal",
  "source",
  "data",
  "code",
  "todo",
  "fixme",
  "null",
  "undefined",
] as const;

describe("scanTextForNames: three pattern families", () => {
  it("catches 'Surname I. O.'", () => {
    expect(excerpts("Автор: Петров П. П., тел. 123")).toContain("Петров П. П.");
  });

  it("catches 'Surname I.' with a single initial", () => {
    expect(excerpts("Написал Петров П. вчера")).toContain("Петров П.");
  });

  it("catches 'I. O. Surname'", () => {
    expect(excerpts("Ревью от И. П. Сидоров получено")).toContain("И. П. Сидоров");
  });

  it("catches 'Name Surname'", () => {
    expect(excerpts("Спросите Иван Смирнов")).toContain("Иван Смирнов");
  });

  it("catches a hyphenated surname", () => {
    expect(excerpts("Контакт: Салтыков-Щедрин М. Е.")).toContain("Салтыков-Щедрин М. Е.");
  });

  it("does not catch a name inside a latin word (boundary)", () => {
    expect(excerpts("xПетров П. П.")).toEqual([]);
  });

  it("does not catch a lone surname without a name/initials", () => {
    expect(excerpts("Файл принадлежит Петрову")).toEqual([]);
  });
});

describe("scanTextForNames: stoplist", () => {
  it("stoplist discards a finding on any match word", () => {
    expect(FIO_STOPLIST).toContain("ошибка");
    expect(excerpts("Ошибка Петров")).toEqual([]);
  });

  it("a stoplisted word other than the first discards the finding too", () => {
    expect(excerpts("Пакет Петров")).toEqual([]);
  });

  it("a name without stoplist words passes", () => {
    expect(excerpts("Олег Кузнецов")).toEqual(["Олег Кузнецов"]);
  });

  it("carries exactly the approved frequent non-names", () => {
    expect([...FIO_STOPLIST]).toEqual(APPROVED_STOPLIST);
  });
});

describe("scanTextForNames: line spans", () => {
  it("yields 1-based match lines", () => {
    const [match] = scanTextForNames("a\nb\nИван Смирнов\nc");
    expect(match?.startLine).toBe(3);
    expect(match?.endLine).toBe(3);
  });
});

describe("scanTextForNames: dedup span", () => {
  it("overlapping chain matches stay distinct — dedup keys on (start,end)", () => {
    // The lookahead chain yields "Ivan Smirnov" and "Smirnov Petrov":
    // overlapping but not identical spans — both must survive. (No pair
    // of current patterns can produce the same span — surname-initials
    // excerpts end with '.', the others with a word — so the key exists
    // defensively for future patterns; this pins the overlap contract.)
    expect(excerpts("Иван Смирнов Петров")).toEqual(["Иван Смирнов", "Смирнов Петров"]);
  });
});

describe("scanTextForNames: roster/confidence", () => {
  const rosterKeys = new Set(rosterKeysOf("Петров Пётр Петрович"));

  it("full-entry roster keys cover 'Surname I. O.'", () => {
    expect(rosterKeys).toContain("петров|пп");
    expect(rosterKeys).toContain("петров|п");
  });

  it("'Petrov P. P.' vs roster 'Petrov Pyotr Petrovich' → high", () => {
    const [match] = scanTextForNames("Петров П. П.", { rosterKeys });
    expect(match?.excerpt).toBe("Петров П. П.");
    expect(match?.confidence).toBe("high");
  });

  it("'Pyotr Petrov' vs the same roster → high (Name Surname)", () => {
    const [match] = scanTextForNames("Пётр Петров", { rosterKeys });
    expect(match?.confidence).toBe("high");
  });

  it("regex-only without roster → low", () => {
    const [match] = scanTextForNames("Петров П. П.");
    expect(match?.confidence).toBe("low");
  });

  it("a foreign surname does not yield high", () => {
    const [match] = scanTextForNames("Сидоров С. С.", { rosterKeys });
    expect(match?.confidence).toBe("low");
  });
});

describe("candidateKey/rosterKeysOf", () => {
  it("'Surname I. O.' → surname|initials", () => {
    expect(candidateKey(["петров", "п", "п"])).toBe("петров|пп");
  });

  it("'Name Surname' → surname|first letter of the name", () => {
    expect(candidateKey(["пётр", "петров"])).toBe("петров|п");
  });

  it("no full surname → undefined", () => {
    expect(candidateKey(["п", "п"])).toBeUndefined();
  });

  it("a one-word roster entry yields no keys — 'Surname|' is unmatchable", () => {
    expect(rosterKeysOf("Иванов")).toEqual([]);
    expect(rosterKeysOf(" ".repeat(3))).toEqual([]);
    // Initials-only entries carry no surname either.
    expect(rosterKeysOf("И. П.")).toEqual([]);
  });

  it("roster 'Name Surname' shares the dedupe key with 'Surname N.'", () => {
    // Either edge word may be the surname in a pattern match — the same
    // person must produce the same candidate key from both spellings.
    const nameFirst = new Set(rosterKeysOf("Пётр Иванов"));
    const surnameFirst = new Set(rosterKeysOf("Иванов П."));
    expect(nameFirst.has("иванов|п")).toBe(true);
    expect(surnameFirst.has("иванов|п")).toBe(true);
    // Both spellings upgrade their matches to high confidence.
    const [m1] = scanTextForNames("Пётр Иванов", { rosterKeys: nameFirst });
    const [m2] = scanTextForNames("Иванов П.", { rosterKeys: surnameFirst });
    expect(m1?.confidence).toBe("high");
    expect(m2?.confidence).toBe("high");
  });
});

describe("candidateKey/rosterKeysOf: minimum-length boundary", () => {
  it("a single full word yields 'word|' — its letter never counts as an initial", () => {
    expect(candidateKey(["иван"])).toBe("иван|");
  });

  it("a two-letter word already is a full surname", () => {
    expect(candidateKey(["ив"])).toBe("ив|");
  });

  it("present initials silence the name's first letter", () => {
    expect(candidateKey(["иван", "петров", "п"])).toBe("петров|п");
  });

  it("a two-letter first roster word still reads as a surname", () => {
    expect(rosterKeysOf("ив петров")).toContain("ив|п");
  });

  it("a two-letter second roster word still reads as a surname", () => {
    expect(rosterKeysOf("петров ив")).toContain("ив|п");
  });
});

describe("scanTextForNames: bounded runtime", () => {
  it("a pathological repetitive input does not blow up time", () => {
    // 500k almost-matches: patterns are linear, no backtracking.
    const text = "Аа аа. ".repeat(100_000);
    const started = performance.now();
    scanTextForNames(text);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("comma-separated names do not eat the separator", () => {
    const found = excerpts("Иван Смирнов, Олег Кузнецов");
    expect(found).toContain("Иван Смирнов");
    expect(found).toContain("Олег Кузнецов");
  });
});
