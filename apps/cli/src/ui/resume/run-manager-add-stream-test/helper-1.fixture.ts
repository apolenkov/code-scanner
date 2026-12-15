import { expect, vi } from "vitest";

import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import { env, preflightDeps } from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";

export function caseSetup0001(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
  calls: MutableArray<string>,
): import("../run-manager.js").UiRunManager {
  return createUiRunManager({
    store,
    historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: ({ item }) => {
          if (id === "pi") calls.push(item.path);
          return Promise.resolve({ status: "ok", findings: [] });
        },
      })),
      close: () => Promise.resolve(),
    }),
  });
}

export async function caseStep0002(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly id: string;
    readonly manager: import("../run-manager.js").UiRunManager;
    readonly calls: MutableArray<string>;
  }>,
): Promise<void> {
  const { store, id, manager, calls } = context;
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  await manager.addStream(id, { detectorId: "pi" });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(calls).toEqual(["source.ts"]);
  expect(store.files(id)[0]?.piStatus).toBe("checked");
  await manager.shutdown();
}

function splitStep0001(
  scannedPathSets: MutableArray<string[]>,
  groupPaths: string[],
): Promise<{
  status: "ok";
  findings: {
    kind: "internal-domain";
    span: { startLine: number; endLine: number };
    excerpt: string;
    confidence: "high";
    detectorVersion: string;
  }[];
}> {
  scannedPathSets.push(groupPaths);
  return Promise.resolve({
    status: "ok" as const,
    findings:
      groupPaths.includes("a.ts") && groupPaths.includes("b.ts")
        ? [
            {
              kind: "internal-domain" as const,
              span: { startLine: 1, endLine: 1 },
              excerpt: "synthetic-marker.invalid",
              confidence: "high" as const,
              detectorVersion: "oss@test-v1",
            },
          ]
        : [],
  });
}

interface SplitStep0002Context {
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
}

export async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { started, manager, id, store } = splitContext;
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined(), {
    timeout: 5000,
  });
  const binary = store.files(id).find((file) => file.path === "z.bin");
  expect(binary).toMatchObject({
    piStatus: "technical-skip",
    piReason: "file-excluded",
  });
  expect(binary?.streams.get("pi")).toBe("skipped");
  expect(store.scanRuns(id).find((run) => run.streamKey === "pi")?.status).toBe("stopped-manual");
  await manager.shutdown();
}

interface SplitStep0003Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly piSuffix: { value: string };
}

export async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { manager, repo, store, started, piSuffix } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  await manager.addStream(id, { detectorId: "pi" });
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined(), {
    timeout: 5000,
  });
  const interrupted = store.scanRuns(id).find((run) => run.streamKey === "pi");
  expect(interrupted?.detectorFp).toBe("pi@test-v1");
  expect(interrupted?.status).not.toBe("completed");
  setField(piSuffix, "value", "+batch");
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(/--no-pi-batch/);
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(/new scan/);
  expect(store.scanRuns(id)).toHaveLength(2);
}

export interface SplitStep0004Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly expectExcludedRows: (id: string) => void;
  readonly root: string;
}

export interface SplitStep0005Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly pathSetSignatures: () => string[];
}

export async function splitStep0006(
  id: string,
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
  signal: AbortSignal,
): Promise<
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never }
> {
  if (id === "pi") {
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), {
        once: true,
      });
    });
    return { status: "error" as const, code: "test-aborted" };
  }
  return { status: "ok" as const, findings: [] };
}

export async function splitStep0007(
  id: string,
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
  signal: AbortSignal,
): Promise<
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never }
> {
  if (id === "pi") {
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), {
        once: true,
      });
    });
    return { status: "error" as const, code: "test-aborted" };
  }
  return { status: "ok" as const, findings: [] };
}

export interface SplitStep0008Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly excluded: { piStatus: string; piReason: string };
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly root: string;
}

export interface SplitStep0009Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly pathSetSignatures: () => string[];
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
}

export interface SplitStep0010Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export function splitStep0011(
  paths: readonly string[] | undefined,
  scannedPathSets: MutableArray<string[]>,
): Promise<{
  status: "ok";
  findings: {
    kind: "internal-domain";
    span: { startLine: number; endLine: number };
    excerpt: string;
    confidence: "high";
    detectorVersion: string;
  }[];
}> {
  const groupPaths = [...(paths ?? [])];
  return splitStep0001(scannedPathSets, groupPaths);
}

export interface SplitStep0012Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0013Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0014Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0015Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0016Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0017Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0018Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0019Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0020Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0021Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0022Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0023Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export interface SplitStep0024Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pathSetSignatures: () => string[];
  readonly firstContent: "const shared = true;\n";
}

export type SplitObject0001Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "env" | "warn" | "preflightDeps" | "buildDetectors"
>;

export type SplitObject0002Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "historyPath" | "env" | "warn" | "preflightDeps" | "buildDetectors"
>;

export type SplitObject0003Type = Pick<
  import("../../../stream-activity/wire-detectors.js").BuiltDetectors,
  "detectors" | "close"
>;

export type SplitObject0004Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "store" | "historyPath" | "env" | "preflightDeps" | "buildDetectors"
>;

export interface SplitStep0026Context {
  readonly repo: string;
  readonly root: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly firstContent: "const shared = true;\n";
}
