// One source of the full check composition and shared fast-check definitions.
// `check:full` and the safe fallback of `check:push` execute this list.
export interface CheckStep {
  readonly id: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly phase: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly skipReason?: string;
}

export const MAX_PARALLEL_STEPS = 4;
export const ESLINT_FAST_ARGS = [
  "exec",
  "eslint",
  "--max-warnings",
  "0",
  "--no-warn-ignored",
  "--cache",
  "--cache-location",
  "node_modules/.cache/eslint/",
] as const;
export const ESLINT_GUARD_FAST_ARGS = [
  "exec",
  "eslint",
  "--no-inline-config",
  "--config",
  "eslint-config/suppression-guard.ts",
  "--max-warnings",
  "0",
  "--no-warn-ignored",
  "--cache",
  "--cache-location",
  "node_modules/.cache/eslint-suppression/",
] as const;

const fullStep = (id: string, script: string): CheckStep => ({
  id,
  command: "pnpm",
  args: [script],
  phase: 2,
});

const sequential = (steps: readonly CheckStep[]): readonly CheckStep[] =>
  steps.map((step, index) => ({ ...step, phase: index + 1 }));

const FULL_STEPS: readonly CheckStep[] = [
  {
    id: "docs:diagrams-preflight",
    command: "node",
    args: ["tools/docs-diagrams.ts", "--check"],
    phase: 1,
  },
  { id: "secrets:full", command: "node", args: ["tools/checks/secret-scan.ts"], phase: 1 },
  {
    id: "commitlint:commits",
    command: "pnpm",
    args: ["exec", "commitlint", "--from", "origin/main", "--to", "HEAD"],
    phase: 1,
  },
  {
    id: "audit:dependencies",
    command: "pnpm",
    args: ["audit", "--audit-level", "high"],
    phase: 2,
  },
  fullStep("format:check", "format:check"),
  fullStep("lint", "lint"),
  fullStep("typecheck", "typecheck"),
  fullStep("layers", "layers"),
  fullStep("copies", "copies"),
  fullStep("spec:check", "spec:check"),
  fullStep("repo:lint", "repo:lint"),
  fullStep("build", "build"),
  { id: "cli:smoke", command: "node", args: ["tools/cli-smoke.ts"], phase: 2 },
  {
    id: "test:ci",
    command: "pnpm",
    args: ["test:ci"],
    phase: 2,
    env: { CODESCAN_REQUIRE_GITLEAKS: "1" },
  },
  fullStep("mutation", "mutation"),
  fullStep("docs:links", "docs:links"),
  fullStep("docs:diagrams", "docs:diagrams"),
  {
    id: "docs:lychee-online",
    command: "lychee",
    args: ["--config", "lychee.toml", "**/*.md"],
    phase: 2,
  },
  {
    id: "e2e:scale-smoke",
    command: "pnpm",
    args: ["--filter", "@codescan/e2e", "scale-smoke"],
    phase: 2,
  },
];

export const FULL_CHECK_STEPS: readonly CheckStep[] = sequential(FULL_STEPS);

export const fullCheckSteps = (requirePrivateIdentifiers: boolean): readonly CheckStep[] => {
  if (!requirePrivateIdentifiers) return FULL_CHECK_STEPS;
  return FULL_CHECK_STEPS.map((step) =>
    step.id === "test:ci"
      ? { ...step, env: { ...step.env, CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS: "1" } }
      : step,
  );
};
