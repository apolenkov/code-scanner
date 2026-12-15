import { describe, expect, it } from "vitest";

import { CentralHistoryError } from "../central/lease.js";
import { UiApiError } from "../ui/add-stream/api.js";
import { ReportExportError } from "../ui/export/export-db.js";
import { outsideHome } from "../ui/fs/fs-path.js";
import { ArgsError } from "./args-error.js";
import { BaselineFileError } from "./baseline-file.js";

const errorOf = (build: () => unknown): Error => {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
  throw new Error("expected the factory to throw");
};

describe("defineErrorType error constructors", () => {
  it("keeps constructor.name equal to the error type name", () => {
    const cases: readonly [string, string, () => Error][] = [
      ["ArgsError", "ArgsError", () => new ArgsError("bad flag")],
      ["BaselineFileError", "BaselineFileError", () => new BaselineFileError("bad baseline")],
      ["CentralHistoryError", "CentralHistoryError", () => new CentralHistoryError("unavailable")],
      ["UiApiError", "UiApiError", () => new UiApiError("not-found", "missing")],
      [
        "ReportExportError",
        "ReportExportError",
        () => new ReportExportError("scan-not-found", "missing"),
      ],
      ["UiFsError", "UiApiError", () => errorOf(outsideHome)],
    ];
    cases.forEach(([constructorName, name, make]) => {
      const error = make();
      expect(error.constructor.name).toBe(constructorName);
      expect(String(error)).toContain(name);
    });
  });

  it("keeps instanceof, message and cause", () => {
    const cause = new Error("inner");
    const error = new BaselineFileError("bad baseline", { cause });
    expect(error).toBeInstanceOf(BaselineFileError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("BaselineFileError");
    expect(error.message).toBe("bad baseline");
    expect(error.cause).toBe(cause);
  });
});
