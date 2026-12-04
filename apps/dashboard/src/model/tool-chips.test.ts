import { describe, expect, it } from "vitest";

import { toolChipsFor } from "./tool-chips.js";

describe("toolChipsFor", () => {
  it("orders AGW, Pi, gitleaks, FIO with per-tool states", () => {
    const chips = toolChipsFor(
      { agw: "error", pi: "checked", oss: "checked" },
      "agw-auth",
      ["agw", "pi", "oss"],
    );
    expect(chips.map((chip) => chip.tool)).toEqual([
      "agw",
      "pi",
      "gitleaks",
      "fio",
    ]);
    expect(chips[0].glyph).toBe("!");
    expect(chips[1].glyph).toBe("✓");
    expect(chips[0].title).toContain("may have been removed");
  });

  it("reads gitleaks and fio from the oss stream and says so", () => {
    const chips = toolChipsFor({ oss: "checked" }, undefined, ["oss"]);
    expect(chips[2].glyph).toBe("✓");
    expect(chips[2].viaOss).toBe(true);
    expect(chips[2].title).toContain("via oss");
  });

  it("marks untouched files of selected streams as waiting", () => {
    const chips = toolChipsFor({}, undefined, ["agw", "pi", "oss"]);
    expect(chips.map((chip) => chip.glyph)).toEqual(["…", "…", "…", "…"]);
  });

  it("dims tools the scan did not select", () => {
    const chips = toolChipsFor({ oss: "checked" }, undefined, ["oss"]);
    expect(chips[0].state).toBe("unselected");
    expect(chips[0].glyph).toBe("");
    expect(chips[2].state).toBe("checked");
  });

  it("shows skipped distinctly from errors", () => {
    const chips = toolChipsFor({ agw: "skipped" }, undefined, ["agw"]);
    expect(chips[0].glyph).toBe("⊘");
  });

  it("dims oss subtools the scan did not select", () => {
    const chips = toolChipsFor(
      { oss: "checked" },
      undefined,
      ["oss"],
      ["gitleaks"],
    );
    const gitleaks = chips.find((chip) => chip.tool === "gitleaks");
    const fio = chips.find((chip) => chip.tool === "fio");
    expect(gitleaks?.state).toBe("checked");
    expect(fio?.state).toBe("unselected");
    expect(fio?.glyph).toBe("");
  });

  it("reads words only on the chip the code blames", () => {
    const chips = toolChipsFor({ agw: "error", pi: "error" }, "agw-auth", [
      "agw",
      "pi",
      "oss",
    ]);
    const pi = chips.find((chip) => chip.tool === "pi");
    const agw = chips.find((chip) => chip.tool === "agw");
    expect(agw?.title).toContain("may have been removed");
    expect(pi?.title).toBe("Pi couldn't check this file");
    expect(pi?.title).not.toContain("may have been removed");
  });

  it("prefers per-tool states over via-oss when the server knows them", () => {
    const chips = toolChipsFor(
      { oss: "error" },
      "oss-gitleaks-spawn",
      ["oss"],
      undefined,
      { gitleaks: "error", fio: "checked" },
    );
    const gitleaks = chips.find((chip) => chip.tool === "gitleaks");
    const fio = chips.find((chip) => chip.tool === "fio");
    expect(gitleaks?.state).toBe("error");
    expect(gitleaks?.viaOss).toBe(false);
    expect(gitleaks?.title).not.toContain("via oss");
    expect(fio?.state).toBe("checked");
    expect(fio?.viaOss).toBe(false);
  });
});
