import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import { completedGroup } from "../../test-utils/async-fixture/central-history.fixture.js";
import { beginCentralRun, type RunHistorySummary } from "../run.js";
import type { SplitStep0052Context } from "./helper-1.fixture.js";
import {
  splitObject0003,
  splitObject0004,
  splitObject0006,
  splitStep0036,
  splitStep0037,
} from "./helper-2.fixture.js";

async function splitStep0038(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0036(path, summary, root);
}

async function splitStep0039(path: string, root: string): Promise<void> {
  await splitStep0037(path, root);
}

async function splitStep0040(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0038(path, summary, root);
}

async function splitStep0041(path: string, root: string): Promise<void> {
  await splitStep0039(path, root);
}

async function splitStep0042(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0040(path, summary, root);
}

async function splitStep0043(path: string, root: string): Promise<void> {
  await splitStep0041(path, root);
}

async function splitStep0044(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0042(path, summary, root);
}

async function splitStep0045(path: string, root: string): Promise<void> {
  await splitStep0043(path, root);
}

async function splitStep0046(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0044(path, summary, root);
}

async function splitStep0047(path: string, root: string): Promise<void> {
  await splitStep0045(path, root);
}

async function splitStep0048(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0046(path, summary, root);
}

async function splitStep0049(path: string, root: string): Promise<void> {
  await splitStep0047(path, root);
}

async function splitStep0052(splitContext: SplitStep0052Context): Promise<void> {
  const { path, first, firstRunId, root } = splitContext;
  const resumed = beginCentralRun(openHistory(path), new AbortController(), "crash-scan");
  try {
    const resumedRunId = resumed.resumeScan({ startedAt: 200 });
    expect(resumed.scanId).toBe(first.scanId);
    expect(resumedRunId).not.toBe(firstRunId);
    const sha256 = "b".repeat(64);
    resumed.onGroupCompleted({
      sha256,
      paths: ["src/b.ts"],
      ...splitObject0006(sha256),
    });
    resumed.finish("completed", undefined);
  } finally {
    resumed.close();
  }
  await splitStep0049(path, root);
}

export async function splitStep0053(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "codescan-central-crash-"));
  const path = join(root, "history.db");
  const deadStore = openHistory(path, { now: () => 1000 });
  const first = beginCentralRun(deadStore, new AbortController(), "crash-scan");
  const firstRunId = first.openScan({
    ...splitObject0004(),
  });
  first.onGroupCompleted(completedGroup("committed excerpt"));
  deadStore.close();
  await splitStep0052({ path, first, firstRunId, root });
}

export async function splitStep0058(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "codescan-central-summary-"));
  const path = join(root, "history.db");
  const summary: RunHistorySummary = {
    durationMs: 12,
    usage: {
      piCalls: 1,
      piAttempts: 1,
      piTokens: { input: 7, output: 3 },
    },
    counts: {
      files: 1,
      findings: 0,
      flagged: 0,
      clean: 1,
      skipped: 0,
      errors: 0,
    },
    ...splitObject0003(),
  };
  await splitStep0048(path, summary, root);
}
