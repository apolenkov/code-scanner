import { describe, expect, it } from "vitest";

import type { ApiFileRow } from "../api/types.js";
import { makeApiFile, makeFinding } from "../test-utils/fixtures.js";
import { toViewerFileVerdicts } from "./file-adapter.js";

describe("toViewerFileVerdicts", () => {
  it("maps API metadata rows to the catalog verdict model", () => {
    const rows: readonly ApiFileRow[] = [
      {
        path: "src/a.ts",
        sha256: "a".repeat(64),
        verdict: "flagged",
        streams: { oss: "checked" },
      },
      {
        path: "src/b.ts",
        sha256: "b".repeat(64),
        verdict: "error",
        errorCode: "agw-unavailable",
        streams: { agw: "error" },
      },
      {
        path: "src/c.ts",
        sha256: "c".repeat(64),
        verdict: "skipped",
        skipReason: "binary",
        streams: { oss: "skipped" },
      },
    ];

    expect(
      toViewerFileVerdicts(rows, [
        makeFinding({ id: "f1", paths: ["src/a.ts", "src/c.ts"] }),
      ]),
    ).toEqual([
      {
        path: "src/a.ts",
        verdict: "flagged",
        findingIds: ["f1"],
        sha256: "a".repeat(64),
      },
      {
        path: "src/b.ts",
        verdict: "error",
        code: "agw-unavailable",
        findingIds: [],
        sha256: "b".repeat(64),
      },
      {
        path: "src/c.ts",
        verdict: "skipped",
        reason: "binary",
        findingIds: ["f1"],
        sha256: "c".repeat(64),
      },
    ]);
  });

  it("keeps the findings of a file that ended with an error", () => {
    const row: ApiFileRow = {
      path: "src/b.ts",
      sha256: "b".repeat(64),
      verdict: "error",
      errorCode: "oss-fio-timeout",
      streams: { oss: "error" },
    };
    expect(
      toViewerFileVerdicts(
        [row],
        [makeFinding({ id: "f1", paths: ["src/b.ts"] })],
      )[0]?.findingIds,
    ).toEqual(["f1"]);
  });

  it("fails closed when a skipped API row has no reason", () => {
    const row: ApiFileRow = {
      path: "src/c.ts",
      sha256: "c".repeat(64),
      verdict: "skipped",
      streams: {},
    };

    expect(() => toViewerFileVerdicts([row], [])).toThrow(
      "skipped API file row is missing skipReason",
    );
  });

  it("fails closed when a skipped API row has an unknown reason", () => {
    const row: ApiFileRow = {
      path: "src/c.ts",
      sha256: "c".repeat(64),
      verdict: "skipped",
      skipReason: "future-reason",
      streams: {},
    };

    expect(() => toViewerFileVerdicts([row], [])).toThrow(
      "skipped API file row has an unknown skipReason",
    );
  });

  it("accepts the explicit Pi not-selected skip reason", () => {
    const row: ApiFileRow = {
      path: "src/cold.ts",
      sha256: "c".repeat(64),
      verdict: "skipped",
      skipReason: "pi-not-selected",
      streams: { pi: "skipped" },
    };

    expect(toViewerFileVerdicts([row], [])).toEqual([
      {
        path: row.path,
        verdict: "skipped",
        reason: "pi-not-selected",
        findingIds: [],
        sha256: row.sha256,
      },
    ]);
  });

  it("fails closed when an API row carries an unknown verdict", () => {
    // The wire type promises `Verdict`, but a stale bundle or proxy can
    // deliver anything — an unmapped verdict must not become `undefined`.
    const row: ApiFileRow = {
      ...makeApiFile({ path: "src/x.ts" }),
      verdict: "quarantine" as unknown as ApiFileRow["verdict"],
    };

    expect(() => toViewerFileVerdicts([row], [])).toThrow(/unknown verdict/);
  });

  it("preserves Pi selection and drops a stored Laya assessment on flagged rows", () => {
    const row = {
      ...makeApiFile({ path: "src/person.ts" }),
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
      layaAssessment: { status: "error", code: "synthetic" },
    } as unknown as ApiFileRow;

    expect(
      toViewerFileVerdicts(
        [row],
        [makeFinding({ id: "f-person", paths: [row.path] })],
      ),
    ).toEqual([
      {
        path: row.path,
        verdict: "flagged",
        findingIds: ["f-person"],
        sha256: row.sha256,
        piStatus: "checked",
        piReason: "laya-threshold",
        piSelectionReason: "laya-threshold",
      },
    ]);
  });
});
