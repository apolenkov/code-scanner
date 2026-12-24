import { describe, expect, it } from "vitest";

import { toolChipsFor } from "./tool-chips.js";

const chipsOf = (
  streams: Readonly<Record<string, string>>,
  errorCode: string | undefined,
  selected: readonly string[],
) => toolChipsFor({ streams, errorCode, selected });

const perToolStates = (): void => {
  const chips = chipsOf({ agw: "error", pi: "checked", oss: "checked" }, "agw-auth", [
    "agw",
    "pi",
    "oss",
  ]);
  expect(chips.map((chip) => chip.tool)).toEqual(["agw", "pi", "gitleaks", "fio"]);
  expect(chips[0].glyph).toBe("!");
  expect(chips[1].glyph).toBe("✓");
  expect(chips[0].title).toContain("may have been removed");
};

const ossFallback = (): void => {
  const chips = toolChipsFor({
    streams: { oss: "checked" },
    errorCode: undefined,
    selected: ["oss"],
  });
  expect(chips[2].glyph).toBe("✓");
  expect(chips[2].viaOss).toBe(true);
  expect(chips[2].title).toContain("via oss");
};

const waitingUntouched = (): void => {
  const chips = chipsOf({}, undefined, ["agw", "pi", "oss"]);
  expect(chips.map((chip) => chip.glyph)).toEqual(["…", "…", "…", "…"]);
};

const unselectedDims = (): void => {
  const chips = chipsOf({ oss: "checked" }, undefined, ["oss"]);
  expect(chips[0].state).toBe("unselected");
  expect(chips[0].glyph).toBe("");
  expect(chips[2].state).toBe("checked");
};

const skippedDistinct = (): void => {
  const chips = chipsOf({ agw: "skipped" }, undefined, ["agw"]);
  expect(chips[0].glyph).toBe("⊘");
};

const ossSubtoolsDims = (): void => {
  const chips = toolChipsFor({
    streams: { oss: "checked" },
    errorCode: undefined,
    selected: ["oss"],
    ossTools: ["gitleaks"],
  });
  const gitleaks = chips.find((chip) => chip.tool === "gitleaks");
  const fio = chips.find((chip) => chip.tool === "fio");
  expect(gitleaks?.state).toBe("checked");
  expect(fio?.state).toBe("unselected");
  expect(fio?.glyph).toBe("");
};

const wordsOnBlamedChip = (): void => {
  const chips = chipsOf({ agw: "error", pi: "error" }, "agw-auth", ["agw", "pi", "oss"]);
  const pi = chips.find((chip) => chip.tool === "pi");
  const agw = chips.find((chip) => chip.tool === "agw");
  expect(agw?.title).toContain("may have been removed");
  expect(pi?.title).toBe("Pi couldn't check this file");
  expect(pi?.title).not.toContain("may have been removed");
};

const perToolPreferred = (): void => {
  const chips = toolChipsFor({
    streams: { oss: "error" },
    errorCode: "oss-gitleaks-spawn",
    selected: ["oss"],
    tools: { gitleaks: "error", fio: "checked" },
  });
  const gitleaks = chips.find((chip) => chip.tool === "gitleaks");
  const fio = chips.find((chip) => chip.tool === "fio");
  expect(gitleaks?.state).toBe("error");
  expect(gitleaks?.viaOss).toBe(false);
  expect(gitleaks?.title).not.toContain("via oss");
  expect(fio?.state).toBe("checked");
  expect(fio?.viaOss).toBe(false);
};

describe("toolChipsFor", () => {
  it("orders AGW, Pi, gitleaks, FIO with per-tool states", perToolStates);
  it("reads gitleaks and fio from the oss stream and says so", ossFallback);
  it("marks untouched files of selected streams as waiting", waitingUntouched);
  it("dims tools the scan did not select", unselectedDims);
  it("shows skipped distinctly from errors", skippedDistinct);
  it("dims oss subtools the scan did not select", ossSubtoolsDims);
  it("reads words only on the chip the code blames", wordsOnBlamedChip);
  it("prefers per-tool states over via-oss when the server knows them", perToolPreferred);
});
