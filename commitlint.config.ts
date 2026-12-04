import { RuleConfigSeverity, type UserConfig } from "@commitlint/types";

const config: UserConfig = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // Conventional types plus `merge:`, which GitLab merge commits may carry.
    "type-enum": [
      RuleConfigSeverity.Error,
      "always",
      [
        "build",
        "chore",
        "ci",
        "docs",
        "feat",
        "fix",
        "perf",
        "refactor",
        "revert",
        "style",
        "test",
        "merge",
      ],
    ],
    "scope-enum": [
      RuleConfigSeverity.Error,
      "always",
      [
        "cli",
        "dashboard",
        "viewer",
        "core",
        "detectors",
        "history",
        "report",
        "e2e",
        "pi",
        "pi-gate",
        "pi-gate-service",
        "oss",
        "ui",
        "tools",
        "openspec",
        "spec",
        "adr",
        "architecture",
        "onboarding",
        "readme",
        "lint",
        "benchmark",
        "security",
        "repo",
        "ci",
        "deps",
      ],
    ],
  },
};

export default config;
