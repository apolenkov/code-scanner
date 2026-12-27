import { afterEach, expect, it } from "vitest";

import type { ApiScanDetail } from "../contract/dto.js";
import { readPortablePayload } from "../export/export-payload.js";
import {
  closeHarness,
  get,
  harness,
  holdControl,
  post,
  SCAN_TIMEOUT_MS,
  waitFor,
  waitForTerminal,
} from "./gate-control-test/harness.fixture.js";

afterEach(closeHarness);

const failedSubset = async (original: boolean) => {
  const oss = holdControl();
  oss.failPaths.add("b.ts");
  const setup = await harness({ oss }, { CODE_SCANNER_RETRY_ATTEMPTS: "0" });
  const { manager, repo, store } = setup;
  const selection = { ossTools: ["gitleaks"] as const };
  const request = original ? { streams: ["agw", "oss"], ...selection } : { streams: ["agw"] };
  const { id } = await manager.start({ targetDir: repo, ...request });
  await waitForTerminal(store, id);
  if (!original) {
    await manager.addStream(id, { detectorId: "oss", ...selection });
    await waitFor("failed subset", () => store.scanRuns(id).at(-1)?.status === "completed");
  }
  expect(store.files(id).map((file) => file.verdict)).toEqual(["clean", "error"]);
  await manager.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
  await waitFor("successful sibling", () => store.scanRuns(id).at(-1)?.status === "completed");
  return { ...setup, id, oss };
};

it.each([true, false])(
  "retries only the failed subset after a successful sibling (original: %s)",
  async (original) => {
    const { id, oss, port, store, dbPath } = await failedSubset(original);
    const path = `/api/scans/${id}`;
    const detail = (await (await get(port, path)).json()) as ApiScanDetail;
    expect.soft(detail.outcome?.glyph).toBe("▲");
    expect.soft(detail.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 1 });
    const report = readPortablePayload(dbPath, id);
    expect.soft(report.files[1]).toMatchObject({ tools: { gitleaks: "error", fio: "checked" } });
    expect.soft(report.summary.outcome).toEqual(detail.outcome);
    const before = oss.calls.length;
    expect((await post(port, `${path}/streams/oss/retry`, {})).status).toBe(202);
    await waitFor("retried", () => store.scanRuns(id).at(-1)?.status === "completed");
    expect(store.scanRuns(id).at(-1)?.streamKey).toBe("oss:gitleaks");
    expect(oss.calls.slice(before)).toEqual(["b.ts"]);
    expect(readPortablePayload(dbPath, id).summary.outcome.glyph).toBe("✓");
  },
  SCAN_TIMEOUT_MS,
);

it.each(["oss", "agw"])(
  "keeps the error when Stop interrupts an in-flight %s retry",
  async (detectorId) => {
    const control = holdControl();
    control.failPaths.add("b.ts");
    const setup = await harness(
      { [detectorId]: control },
      { CODE_SCANNER_RETRY_ATTEMPTS: "0" },
      { extraPaths: ["c.ts", "d.ts"] },
    );
    const { manager, repo, store, port, dbPath } = setup;
    const { id } = await manager.start({ targetDir: repo, streams: [detectorId] });
    await waitForTerminal(store, id);
    const before = store.files(id);
    const expected = ["clean", "error", "clean", "clean"];
    expect(before.map((row) => row.verdict)).toEqual(expected);
    control.holdPaths.add("b.ts");
    await manager.retryStream(id, { detectorId });
    await waitFor("retry in flight", () => control.calls.length === 5);
    await manager.stop(id);
    await waitFor("stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    control.release();
    expect.soft(store.files(id)).toEqual(before);
    const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    expect.soft(detail.coverage[detectorId]).toEqual({ checked: 3, skipped: 0, errors: 1 });
    expect(readPortablePayload(dbPath, id).files.map((row) => row.verdict)).toEqual(expected);
  },
  SCAN_TIMEOUT_MS,
);

it(
  "accepts re-adding a failed tool but rejects the checked sibling",
  async () => {
    const { id, manager, store } = await failedSubset(false);
    await expect(
      manager.addStream(id, { detectorId: "oss", ossTools: ["fio"] }),
    ).rejects.toMatchObject({ code: "stream-present" });
    await manager.addStream(id, { detectorId: "oss", ossTools: ["gitleaks"] });
    await waitFor("rechecked", () => store.scanRuns(id).at(-1)?.status === "completed");
    expect(store.files(id).map((file) => file.verdict)).toEqual(["clean", "clean"]);
  },
  SCAN_TIMEOUT_MS,
);

it(
  "retries two failed additions without a full OSS ledger",
  async () => {
    const oss = holdControl();
    const { manager, port, repo, store } = await harness(
      { oss },
      { CODE_SCANNER_RETRY_ATTEMPTS: "0" },
    );
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await waitForTerminal(store, id);
    for (const tool of ["gitleaks", "fio"] as const) {
      oss.failPaths.add("b.ts");
      await manager.addStream(id, { detectorId: "oss", ossTools: [tool] });
      await waitFor("added", () => store.scanRuns(id).at(-1)?.status === "completed");
    }
    expect(store.files(id).map((row) => row.verdict)).toEqual(["clean", "error"]);
    expect((await post(port, `/api/scans/${id}/streams/oss/retry`, {})).status).toBe(202);
    await waitFor("retried", () => store.scanRuns(id).at(-1)?.status === "completed");
    expect(store.files(id).map((row) => row.verdict)).toEqual(["clean", "clean"]);
  },
  SCAN_TIMEOUT_MS,
);
