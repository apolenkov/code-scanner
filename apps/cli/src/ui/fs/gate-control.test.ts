import { rmSync } from "node:fs";

import { afterEach, describe, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  handles,
  holdControl,
  managers,
  roots,
  SCAN_TIMEOUT_MS,
  splitStep0009,
  stores,
} from "./gate-control-test/helper-1.fixture.js";
import {
  harness,
  splitStep0008,
  splitStep0017,
  splitStep0018,
} from "./gate-control-test/helper-2.fixture.js";

vi.mock("@codescan/detectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@codescan/detectors")>()),
  defaultWorkerCount: () => 4,
}));

afterEach(async () => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  await forEachSequential(managers.splice(0), async (manager) => {
    await manager.shutdown().catch(() => undefined);
  });
  stores.splice(0).forEach((store) => {
    {
      store.close();
    }
  });
  roots.splice(0).forEach((root) => {
    {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("gate control", () => {
  it(
    "skips one stream live while the other completes",
    async () => {
      const slow = holdControl();
      await splitStep0008(slow);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "skips a partially checked stream without 409",
    async () => {
      const slow = holdControl();
      slow.holdPaths.add("b.ts");
      const fast = holdControl();
      const { repo, store, port } = await harness({ agw: slow, oss: fast });
      await splitStep0009({ port, repo, slow, store });
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "ordinary resume keeps skipping the flagged stream",
    async () => {
      await splitStep0018();
    },
    SCAN_TIMEOUT_MS,
  );

  splitStep0017();
});
