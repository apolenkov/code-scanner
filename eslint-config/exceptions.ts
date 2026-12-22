// Tool-specific exceptions are limited to files that exercise the named behavior.
import type { Linter } from "eslint";

export const exceptionConfig: Linter.Config[] = [
  {
    files: [
      "tools/release/cli-smoke.ts",
      "tools/repository/core-boundary.test.ts",
      "tools/demo/fixture/demo-git.ts",
      "tools/repository/internal-ids.test.ts",
      "tools/docs/lang-check.ts",
      "tools/release/release-process.ts",
      "tools/release/release-tarball.ts",
      "tools/repository/stop-list.test.ts",
    ],
    // Exception (sonarjs/no-os-command-from-path): git, tar and pnpm are the operator's own tools,
    // found through PATH and started without a shell with fixed arguments.
    rules: { "sonarjs/no-os-command-from-path": "off" },
  },
  {
    files: [
      "tools/test-setup/vitest-global-setup.ts",
      "tools/test-setup/vitest-global-setup.test.ts",
    ],
    // Exception (sonarjs/publicly-writable-directories): TMPDIR is pointed at a private 0700
    // directory, restored and asserted here; no file is made in a shared directory.
    rules: { "sonarjs/publicly-writable-directories": "off" },
  },
  {
    files: ["tools/release/release-tarball.test.ts"],
    // Exception (@typescript-eslint/only-throw-error): the test covers how a thrown non-Error is
    // reported, so it has to throw one.
    rules: { "@typescript-eslint/only-throw-error": "off" },
  },
];
