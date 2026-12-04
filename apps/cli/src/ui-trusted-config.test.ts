import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";
import { queueFixture } from "./test-utils/ui-queue-fixture.js";
import { createUiRunManager } from "./ui-run-manager.js";
import type { UiRunManagerOptions } from "./ui-run-operations.js";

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
  const options = {
    ...fixture.managerOptions,
    inputDeps: { configPath },
    env: { TEST_PI_API_KEY: "synthetic" },
    buildDetectors: build,
  };
  const first = createUiRunManager(options);
  const next = createUiRunManager(options);
  try {
    await writeFile(configPath, JSON.stringify({ pi: TEST_PI_PROVIDER }));
    const { id } = await first.start({
      targetDir: fixture.repo,
      streams: ["pi"],
    });
    await vi.waitFor(() =>
      expect(fixture.store.getScan(id)?.status).toBe("completed"),
    );
    await first.shutdown();
    await next.start({
      targetDir: fixture.repo,
      streams: ["pi"],
      resumeFrom: id,
    });
    await vi.waitFor(() =>
      expect(fixture.store.scanRuns(id)[1]?.status).toBe("completed"),
    );
    await writeFile(
      configPath,
      JSON.stringify({ pi: TEST_PI_PROVIDER, maxFileBytes: 100 }),
    );
    await expect(
      next.addStream(id, { detectorId: "oss" }),
    ).rejects.toMatchObject({ code: "resume-mismatch" });
    expect(fixture.store.scanRuns(id)).toHaveLength(2);
    await writeFile(configPath, JSON.stringify({ pi: TEST_PI_PROVIDER }));
    await next.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
    await vi.waitFor(() =>
      expect(fixture.store.scanRuns(id)[2]?.status).toBe("completed"),
    );
  } finally {
    await first.shutdown();
    await next.shutdown();
    await fixture.close();
  }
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
        issues: [
          expect.stringContaining("missing: providerId, apiKeyEnv, modelId"),
        ],
      },
    });
  } finally {
    await fixture.close();
  }
});

it("checks the Pi key against all configured custom detectors", async () => {
  const fixture = await queueFixture();
  const configPath = join(fixture.root, "operator.json");
  const manager = createUiRunManager({
    ...fixture.managerOptions,
    inputDeps: { configPath },
    env: { TEST_PI_API_KEY: "synthetic" },
  });
  try {
    await writeFile(
      configPath,
      JSON.stringify({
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
      }),
    );
    await expect(
      manager.start({ targetDir: fixture.repo, streams: ["pi"] }),
    ).rejects.toMatchObject({
      details: {
        issues: [expect.stringContaining("belongs to another stream")],
      },
    });
  } finally {
    await manager.shutdown();
    await fixture.close();
  }
});
