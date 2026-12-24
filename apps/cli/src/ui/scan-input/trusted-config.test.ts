import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import type { QueueFixture } from "../../test-utils/ui/ui-queue-fixture.js";
import { queueFixture } from "../../test-utils/ui/ui-queue-fixture.js";
import { createUiRunManager, type UiRunManager } from "../run-manager/run-manager.js";
import type { UiRunManagerOptions } from "../run-manager/run-operations.js";

interface ExtendScanArgs {
  readonly fixture: QueueFixture;
  readonly configPath: string;
  readonly options: UiRunManagerOptions;
}

interface StoredScan {
  readonly fixture: QueueFixture;
  readonly id: string;
  readonly configPath: string;
}

const writeOperatorConfig = async (
  configPath: string,
  config: Readonly<Record<string, unknown>>,
): Promise<void> => {
  await writeFile(configPath, JSON.stringify(config));
};

const operatorManager = (fixture: QueueFixture, configPath: string): UiRunManager =>
  createUiRunManager({
    ...fixture.managerOptions,
    inputDeps: { configPath },
    env: { TEST_PI_API_KEY: "synthetic" },
  });

const startCompletedPiScan = async (
  manager: UiRunManager,
  fixture: QueueFixture,
): Promise<string> => {
  const { id } = await manager.start({ targetDir: fixture.repo, streams: ["pi"] });
  await vi.waitFor(() => {
    expect(fixture.store.getScan(id)?.status).toBe("completed");
  });
  return id;
};

const resumeCompletedPiScan = async (
  manager: UiRunManager,
  { fixture, id }: StoredScan,
): Promise<void> => {
  await manager.start({ targetDir: fixture.repo, streams: ["pi"], resumeFrom: id });
  await vi.waitFor(() => {
    expect(fixture.store.scanRuns(id)[1]?.status).toBe("completed");
  });
};

const expectDriftRefusal = async (
  manager: UiRunManager,
  { id, configPath }: StoredScan,
): Promise<void> => {
  await writeOperatorConfig(configPath, { pi: TEST_PI_PROVIDER, maxFileBytes: 100 });
  await expect(manager.addStream(id, { detectorId: "oss" })).rejects.toMatchObject({
    code: "resume-mismatch",
  });
};

const extendStoredPiScan = async ({
  fixture,
  configPath,
  options,
}: ExtendScanArgs): Promise<void> => {
  const first = createUiRunManager(options);
  const next = createUiRunManager(options);
  try {
    await writeOperatorConfig(configPath, { pi: TEST_PI_PROVIDER });
    const id = await startCompletedPiScan(first, fixture);
    const storedScan: StoredScan = { fixture, id, configPath };
    await first.shutdown();
    await resumeCompletedPiScan(next, storedScan);
    await expectDriftRefusal(next, storedScan);
    expect(fixture.store.scanRuns(id)).toHaveLength(2);
    await writeOperatorConfig(configPath, { pi: TEST_PI_PROVIDER });
    await next.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
    await vi.waitFor(() => {
      expect(fixture.store.scanRuns(id)[2]?.status).toBe("completed");
    });
  } finally {
    await first.shutdown();
    await next.shutdown();
    await fixture.close();
  }
};

const customDetectorOperatorConfig = {
  pi: TEST_PI_PROVIDER,
  customDetectors: [
    {
      id: "fixture-http",
      kind: "http",
      endpoint: "https://example.invalid/test",
      headersEnv: { "X-Test": TEST_PI_PROVIDER.apiKeyEnv },
      kindMap: { "*": "agw-entity" },
    },
  ],
};

it("uses the operator configuration to extend a stored Pi scan in a new manager", async () => {
  const fixture = await queueFixture();
  const configPath = join(fixture.root, "operator.json");
  const build: NonNullable<UiRunManagerOptions["buildDetectors"]> = (input) => {
    expect(input.piProvider).toEqual(TEST_PI_PROVIDER);
    return {
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@synthetic`,
        scan: () => Promise.resolve({ status: "ok", findings: [] }),
      })),
      close: () => Promise.resolve(),
    };
  };
  const options: UiRunManagerOptions = {
    ...fixture.managerOptions,
    inputDeps: { configPath },
    env: { TEST_PI_API_KEY: "synthetic" },
    buildDetectors: build,
  };
  await extendStoredPiScan({ fixture, configPath, options });
});

it("names missing fields and ignores a repository-local provider", async () => {
  const fixture = await queueFixture();
  try {
    await writeFile(
      join(fixture.repo, "code-scanner.config.json"),
      JSON.stringify({ pi: TEST_PI_PROVIDER }),
    );
    await expect(
      fixture.manager.start({ targetDir: fixture.repo, streams: ["pi"] }),
    ).rejects.toMatchObject({
      details: {
        issues: [expect.stringContaining("missing: providerId, apiKeyEnv, modelId")],
      },
    });
  } finally {
    await fixture.close();
  }
});

it("checks the Pi key against all configured custom detectors", async () => {
  const fixture = await queueFixture();
  const configPath = join(fixture.root, "operator.json");
  const manager = operatorManager(fixture, configPath);
  try {
    await writeOperatorConfig(configPath, customDetectorOperatorConfig);
    await expect(manager.start({ targetDir: fixture.repo, streams: ["pi"] })).rejects.toMatchObject(
      {
        details: {
          issues: [expect.stringContaining("belongs to another stream")],
        },
      },
    );
  } finally {
    await manager.shutdown();
    await fixture.close();
  }
});
