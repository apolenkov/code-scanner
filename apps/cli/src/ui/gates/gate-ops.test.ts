// Skip with a lost owner lock reports not-running: the in-memory job is
// stale, the scan is no longer owned by this manager.

import { HistoryOwnershipError } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { createStateCell } from "../../state/state-cell.js";
import { createLocalJob } from "../run-manager/job.js";
import { createSkipStream } from "./gate-ops.js";

describe("skip lock loss", () => {
  it("maps ownership loss to not-running", async () => {
    const scan = {
      id: "s1",
      streams: ["agw"],
      status: "running",
      streamState: undefined,
    };
    const store = {
      getScan: () => scan,
      files: () => [],
      manifest: () => [{ path: "a.ts" }],
      setStreamSkipped: () => {
        throw new HistoryOwnershipError();
      },
    };
    const job = createLocalJob(() => 0);
    job.setOwnerToken("tok");
    const jobs = new Map([["s1", job]]);
    const skip = createSkipStream({
      lifecycle: createStateCell(false),
      store: store as unknown as Parameters<typeof createSkipStream>[0]["store"],
      jobs,
      retry: { retryOne: () => Promise.reject(new Error("unused")) },
    });
    await expect(skip("s1", "agw")).rejects.toMatchObject({
      code: "not-running",
    });
  });
});
