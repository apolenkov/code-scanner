import { expect, it } from "vitest";

import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { runPreflight } from "../preflight.js";
import {
  baseDeps,
  baseInput,
  splitObject0001,
  splitObject0003,
  splitStep0022,
} from "./helper-1.fixture.js";
import { splitStep0020, splitStep0042 } from "./helper-2.fixture.js";

async function splitStep0027(): Promise<void> {
  const commands = createMutableArray<string>();
  const urls = createMutableArray<string>();
  const report = await runPreflight(
    baseInput({
      streams: ["oss"],
      ossTools: ["fio"],
      ...splitObject0001(),
    }),
    baseDeps({
      ...splitObject0003(commands, urls),
    }),
  );
  splitStep0020(report, commands, urls);
}

export function splitStep0043(): void {
  it("never probes or requires credentials for disabled custom detectors", async () => {
    await splitStep0027();
  });
  it("keeps custom HTTP endpoint credentials and arbitrary transport causes out of issues", async () => {
    await splitStep0022();
  });
  it("passes cleanly when everything is available", async () => {
    const report = await runPreflight(baseInput(), baseDeps());
    expect(report.issues).toEqual([]);
    expect(report.notes).toEqual(["internal domains: 3 (seed + --domains-file + NO_PROXY)"]);
  });
  it("notes that unpinned pi results are not reused, without pin values", async () => {
    const report = await runPreflight(baseInput({ piPinned: false }), baseDeps());
    const note = report.notes.find((line) => line.startsWith("pi results"));
    expect(note).toContain("modelRevision");
    expect(note).toContain("routeFingerprint");
    expect(note).toContain("--config");
  });
  splitStep0042();
}
