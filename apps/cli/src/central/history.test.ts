import { describe, it } from "vitest";

import { splitStep0055 } from "./history-test/helper-1.fixture.js";
import { splitStep0056, splitStep0057 } from "./history-test/helper-2.fixture.js";
import { splitStep0053, splitStep0058 } from "./history-test/helper-3.fixture.js";

describe("central and report histories", () => {
  it("persists actual Pi evidence and measured timings in scan history", async () => {
    await splitStep0058();
  });

  it("refuses legacy request-v1 clean results before reading stored results", () => {
    splitStep0055();
  });

  it("resumes an existing scan with the same scan id and a new run id", async () => {
    await splitStep0056();
  });

  it("recovers a scan whose run died with its lease", async () => {
    await splitStep0053();
  });

  splitStep0057();
});
