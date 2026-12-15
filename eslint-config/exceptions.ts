// The only places where a rule is switched off; each block says why the code cannot satisfy it.
import type { Linter } from "eslint";

export const exceptionConfig: Linter.Config[] = [
  {
    files: [
      "tools/cli-smoke.ts",
      "tools/core-agw/core-agw-boundary.test.ts",
      "tools/core-agw/demo-git.ts",
      "tools/docs-diagrams/internal-ids.test.ts",
      "tools/lang-check.ts",
      "tools/release-archive/release-process.ts",
      "tools/release-archive/release-tarball.ts",
      "tools/release-archive/stop-list.test.ts",
    ],
    // Exception (sonarjs/no-os-command-from-path): git, tar and pnpm are the operator's own tools,
    // found through PATH and started without a shell with fixed arguments.
    rules: { "sonarjs/no-os-command-from-path": "off" },
  },
  {
    files: ["tools/demo.ts", "tools/vitest-global-setup.ts", "tools/vitest-no-external-network.ts"],
    // Exception (functional/immutable-data): the exit code, the sandbox HOME and TMPDIR and the
    // network guard exist only as writes to process and globalThis.
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: ["tools/vitest-global-setup.ts", "tools/structure-check/vitest-global-setup.test.ts"],
    // Exception (sonarjs/publicly-writable-directories): TMPDIR is pointed at a private 0700
    // directory, restored and asserted here; no file is made in a shared directory.
    rules: { "sonarjs/publicly-writable-directories": "off" },
  },
  {
    files: ["tools/release-archive/release-tarball.test.ts"],
    // Exception (@typescript-eslint/only-throw-error): the test covers how a thrown non-Error is
    // reported, so it has to throw one.
    rules: { "@typescript-eslint/only-throw-error": "off" },
  },
];
