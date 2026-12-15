import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { it } from "vitest";

import {
  builder,
  createRepo,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitStep0017Context,
  SplitStep0019Context,
  SplitStep0021Context,
  SplitStep0023Context,
  SplitStep0025Context,
  SplitStep0027Context,
  SplitStep0029Context,
  SplitStep0030Context,
  SplitStep0031Context,
  SplitStep0032Context,
  SplitStep0033Context,
} from "./helper-1.fixture.js";
import { splitStep0036 } from "./helper-1.fixture.js";
import { splitObject0001, splitStep0015 } from "./helper-2.fixture.js";

async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0015({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0019(splitContext: SplitStep0019Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0017({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0021(splitContext: SplitStep0021Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0019({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0023(splitContext: SplitStep0023Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0021({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0025(splitContext: SplitStep0025Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0023({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0027(splitContext: SplitStep0027Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0025({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0029(splitContext: SplitStep0029Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0027({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0030(splitContext: SplitStep0030Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0029({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0031(splitContext: SplitStep0031Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0030({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0032(splitContext: SplitStep0032Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0031({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0033(splitContext: SplitStep0033Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0032({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0035(): Promise<void> {
  const { historyPath, repo, root, store } = await createRepo();
  await mkdir(join(repo, "nested"));
  await writeFile(join(repo, "nested", "safe.ts"), "const safe = true;\n");
  execFileSync(GIT_COMMAND, ["add", "nested/safe.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "nested fixture"], {
    cwd: repo,
  });
  const outside = join(root, "outside");
  const externalContent = "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
  await mkdir(outside);
  await writeFile(join(outside, "safe.ts"), externalContent);
  const receivedText = createMutableArray<string>();
  const manager = createUiRunManager({
    ...splitObject0001(store, historyPath, receivedText),
  });
  await splitStep0033({ manager, repo, store, receivedText, outside, externalContent });
}

export function splitStep0037(): void {
  it("does not pass an outside file through a confirmed parent-symlink drift", async () => {
    await splitStep0035();
  });
  it("admits exactly one of two concurrent add-stream confirmations for the same stream", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
      ...manifestHarness(),
    });
    await splitStep0036(manager, repo, store);
  });
}
