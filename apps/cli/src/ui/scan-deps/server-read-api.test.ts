import type { HistoryStore } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  raw,
  serve,
  storeWith,
} from "../../test-utils/ui-api/ui-server.fixture.js";
import { uiReadStoreFrom } from "../read/read.js";
import {
  splitStep0013,
  splitStep0015,
  splitStep0016,
} from "./server-read-api-test/helper-1.fixture.js";
import { splitStep0020, splitStep0028 } from "./server-read-api-test/helper-2.fixture.js";

afterEach(cleanupFixtures);

describe("read API", () => {
  const seeded = (): HistoryStore =>
    storeWith((store) => {
      splitStep0015(store);
    });

  it("GET /api/health → {ok:true, context} with no-store + nosniff", async () => {
    await splitStep0016(seeded);
  });

  it("GET /api/scans returns the canonical scans and total page", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    await splitStep0013(port);
  });

  it("marks a running scan with a dead lease as interrupted", async () => {
    await splitStep0020();
  });

  it("GET /api/scans?repo= filters by repo substring", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const doc = JSON.parse((await raw(port, { path: "/api/scans?repo=bill" })).body) as {
      scans: { id: string }[];
      total: number;
    };
    expect(doc.total).toBe(1);
    expect(doc.scans[0]?.id).toBe("scan-2");
  });

  splitStep0028(seeded);
});
