import { type FastPlan, type PushPlan, type SelectionInput, selectPushPlan } from "../selection.ts";
import type { WorkspacePackage } from "../workspace.ts";

const CORE = "@codescan/core";

export const packages: readonly WorkspacePackage[] = [
  {
    name: "@codescan/cli",
    dir: "apps/cli",
    dependencies: [CORE, "@codescan/detectors", "@codescan/history", "@codescan/report"],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/detectors",
    dir: "packages/detectors",
    dependencies: [CORE],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/report",
    dir: "packages/report",
    dependencies: [CORE],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: CORE,
    dir: "packages/core",
    dependencies: [],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/ui",
    dir: "packages/ui",
    dependencies: ["react"],
    hasTestScript: false,
    fileReadingTests: [],
  },
];

export const baseInput = (overrides: Partial<SelectionInput> = {}): SelectionInput => ({
  changedFiles: [],
  targetIsMain: false,
  originMainAvailable: true,
  packages,
  ...overrides,
});

export const fastPlan = (pushPlan: PushPlan): FastPlan => {
  if (pushPlan.kind !== "fast") {
    throw new Error(`expected fast plan, got full: ${pushPlan.reason}`);
  }
  return pushPlan;
};

export const fullReason = (input: SelectionInput): string => {
  const plan = selectPushPlan(input);
  if (plan.kind !== "full") throw new Error("expected full plan");
  return plan.reason;
};

export const changedInput = (changedFiles: readonly string[]): SelectionInput =>
  baseInput({ changedFiles });

export const idsOf = (pushPlan: PushPlan): readonly string[] =>
  fastPlan(pushPlan).steps.map((step) => step.id);

export const stepOf = (pushPlan: PushPlan, id: string): FastPlan["steps"][number] | undefined =>
  fastPlan(pushPlan).steps.find((step) => step.id === id);

export const REPOSITORY_ID = "test:repository";
