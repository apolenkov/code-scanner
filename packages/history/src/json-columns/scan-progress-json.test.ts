import { describe, expect, it } from "vitest";

import { decodeScanProgress, encodeScanProgress } from "./scan-progress-json.js";

const nullTest = (): void => {
  it("returns undefined for NULL", () => {
    expect(decodeScanProgress(null, "scans.progress_json")).toBeUndefined();
  });
};

const decodeTest = (): void => {
  it("decodes perStream and streamActivity", () => {
    expect(
      decodeScanProgress(
        JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 2, errors: 0 } },
          streamActivity: { agw: 123 },
        }),
        "scans.progress_json",
      ),
    ).toEqual({
      perStream: { agw: { checked: 1, skipped: 2, errors: 0 } },
      streamActivity: { agw: 123 },
    });
  });
};

const unknownKeysTest = (): void => {
  it("ignores unknown top-level keys", () => {
    expect(
      decodeScanProgress(
        JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: {},
          paths: ["a.ts"],
        }),
        "scans.progress_json",
      ),
    ).toEqual({
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      streamActivity: {},
    });
  });
};

const filesTest = (): void => {
  it("round-trips the file denominator and accepts old rows without it", () => {
    const decoded = decodeScanProgress(
      encodeScanProgress({
        perStream: { oss: { checked: 26, skipped: 0, errors: 0 } },
        streamActivity: {},
        files: 26,
      }),
      "scans.progress_json",
    );
    expect(decoded?.files).toBe(26);
    expect(
      decodeScanProgress(
        JSON.stringify({
          perStream: { oss: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: {},
        }),
        "scans.progress_json",
      ),
    ).not.toHaveProperty("files");
  });
};

const protoTest = (): void => {
  it("keeps a __proto__ stream through encode/decode", () => {
    const record = {
      perStream: Object.fromEntries([
        ["__proto__", { checked: 1, skipped: 0, errors: 0 }],
      ]) as Record<string, { checked: number; skipped: number; errors: number }>,
      streamActivity: Object.fromEntries([["__proto__", 123]]) as Record<string, number>,
    };
    const decoded = decodeScanProgress(encodeScanProgress(record), "scans.progress_json");
    expect(Object.hasOwn(decoded?.perStream ?? {}, "__proto__")).toBe(true);
    expect(Object.entries(decoded?.perStream ?? {})).toEqual([
      ["__proto__", { checked: 1, skipped: 0, errors: 0 }],
    ]);
    expect(Object.entries(decoded?.streamActivity ?? {})).toEqual([["__proto__", 123]]);
  });
};

const nonNumericTest = (): void => {
  it("rejects non-numeric counters", () => {
    expect(() =>
      decodeScanProgress(
        JSON.stringify({
          perStream: { agw: { checked: "1", skipped: 0, errors: 0 } },
          streamActivity: {},
        }),
        "scans.progress_json",
      ),
    ).toThrow(/progress_json/);
  });
};

const corruptTest = (): void => {
  it.each(["not json", "[]", "42", '"text"'])(
    "throws on a corrupt snapshot %j like the other JSON columns",
    (raw) => {
      expect(() => decodeScanProgress(raw, "scans.progress_json")).toThrow(/progress_json/);
    },
  );
};

describe("decodeScanProgress", () => {
  nullTest();
  decodeTest();
  unknownKeysTest();
  filesTest();
  protoTest();
  nonNumericTest();
  corruptTest();
});
