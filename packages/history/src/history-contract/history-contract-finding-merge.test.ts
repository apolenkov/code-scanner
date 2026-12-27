import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";

const short = finding({
  kind: "person-name",
  severity: "low",
  confidence: "low",
  span: { startLine: 1, endLine: 1 },
  excerpt: "Masked sample",
});
const long = finding({
  kind: "person-name",
  severity: "high",
  confidence: "high",
  span: { startLine: 1, endLine: 3 },
  excerpt: "Masked sample",
});

describe("finding merge in history", () => {
  it.each([
    [short, long],
    [long, short],
  ])("keeps the maximum severity and full range in either order", (first, second) => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [first] }));
    store.recordGroup("scan-1", completedGroup({ findings: [second] }));
    store.close();

    const reopened = openStore(dbPath);
    expect(reopened.findings("scan-1")).toEqual([long]);
    expect(reopened.consolidatedFindings("scan-1")).toEqual([long]);
  });
  it("does not erase a known range when a later emission omits it", () => {
    const store = openStore(dbPathIn(tempDir()));
    const { span, ...withoutSpan } = long;
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [long] }));
    store.recordGroup("scan-1", completedGroup({ findings: [withoutSpan] }));
    expect(store.consolidatedFindings("scan-1")[0]?.span).toEqual(span);
  });
});
