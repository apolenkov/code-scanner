/// <reference types="node" />

import { builtinModules } from "node:module";

import type { Linter } from "eslint";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";

import {
  applicationIntegrationZones,
  applicationZones,
  cliIntegrationZones,
  cliZones,
  coreApplicationDir,
  coreDomainDir,
  detectorPackageZones,
  detectorSharedZones,
  detectorStreamZones,
  domainZones,
} from "./zones.ts";

const builtinModulePattern = builtinModules
  .map((name) => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`))
  .join("|");

const domainFiles = `${coreDomainDir}/**/*.ts`;
const applicationFiles = `${coreApplicationDir}/**/*.ts`;

// Integration contour: files that wire their layer to real adapters. They
// stay inside the boundary under a dedicated zone (see zones.ts); the lists
// here keep the exemption to exactly these files, so a new test must be
// named here on purpose.
const cliIntegrationFiles = [
  "apps/cli/src/central/history-request-safety.test.ts",
  "apps/cli/src/central/history.test.ts",
  "apps/cli/src/central/run-progress.test.ts",
  "apps/cli/src/pi/endpoint-resolve.test.ts",
];
const applicationIntegrationFiles = [
  "packages/core/src/application/detector-outcome/detector-error-findings.test.ts",
  "packages/core/src/application/scan-result/scan-coverage-errors.test.ts",
  "packages/core/src/application/scan-result/scan-diagnostics.test.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator-cache-and-read-phase.test.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator-pi-and-concurrency.test.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator-resume.test.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator-stop-and-failures.test.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator.fixture.ts",
  "packages/core/src/application/scan-orchestrator/scan-orchestrator.test.ts",
  "packages/core/src/application/scan-group/scan-pack-batching-streams.test.ts",
  "packages/core/src/application/scan-group/scan-pack-plan.test.ts",
  "packages/core/src/application/scan-group/scan-pack.fixture.ts",
  "packages/core/src/application/scan-group/scan-pack.test.ts",
  "packages/core/src/application/scan-dispatch/scan-timings.test.ts",
  "packages/core/src/application/scan-dispatch/scan-two-phase.test.ts",
];

export const boundaryConfig: Linter.Config[] = [
  // Flat config replaces rule options rather than merging them. The generic
  // facade policy must precede the stricter domain/application policies.
  {
    files: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@codescan/*/*"],
              message:
                "Consume workspace packages through their index.ts barrel (@codescan/<pkg>), not deep internal paths (module-import-boundaries).",
            },
          ],
        },
      ],
    },
  },
  // Resolver so import-x/no-restricted-paths can map specifiers to real paths;
  // without it the rule silently matches nothing and every zone is an inert
  // no-op.
  {
    settings: {
      // ExportMap (no-cycle) only parses files with a listed extension.
      "import-x/extensions": [".ts", ".tsx", ".js", ".mjs", ".cjs"],
      "import-x/resolver-next": [
        createTypeScriptImportResolver({
          noWarnOnMultipleProjects: true,
          project: [
            "packages/core/tsconfig.json",
            "packages/detectors/tsconfig.json",
            "packages/report/tsconfig.json",
            "packages/history/tsconfig.json",
            "packages/e2e/tsconfig.json",
            "apps/cli/tsconfig.json",
            "apps/viewer/tsconfig.json",
            "apps/dashboard/tsconfig.json",
          ],
        }),
      ],
    },
  },
  // Runtime import cycles (value imports; `import type` is ignored by the
  // rule) make ESM load order fragile: a module-level read of a cycle peer
  // hits the TDZ. Keep the value graph acyclic.
  {
    files: ["**/*.{ts,tsx}"],

    plugins: { "import-x": importX },
    rules: { "import-x/no-cycle": "error" },
  },
  // Core domain purity. Two mechanisms: no-restricted-paths zones keep the
  // layer inside domain/ (relative paths), and no-restricted-imports bans
  // node builtins and cross-package specifiers outright — value OR type — so
  // deleting every adapter still leaves a domain that compiles.
  {
    files: [domainFiles],

    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: domainZones }],
    },
  },
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    ignores: cliIntegrationFiles,
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: cliZones }],
    },
  },
  // Integration contour: the files above stay checked — only the ui/ edge of
  // the zone opens for them (see cliIntegrationZones in zones.ts).
  {
    files: cliIntegrationFiles,
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: cliIntegrationZones }],
    },
  },
  {
    files: [domainFiles],

    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: String.raw`^(?!\.)`,
              message:
                "domain/ is pure: no external imports at all — no node builtins, no package specifiers, no third-party deps; only relative imports inside domain/ (module-import-boundaries).",
            },
          ],
        },
      ],
    },
  },
  // Domain test contour keeps the same purity — node builtins, package
  // specifiers and deps stay banned — with a single carve-out for the test
  // runner itself: without `vitest` a test file inside domain/ cannot exist.
  {
    files: [`${coreDomainDir}/**/*.test.ts`],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: String.raw`^(?!\.|vitest$)`,
              message:
                "domain/ tests may import only relative modules and vitest — no node builtins, package specifiers or third-party deps (module-import-boundaries).",
            },
          ],
        },
      ],
    },
  },
  // Core application layer: orchestration through ports, never direct I/O.
  // fs/child_process/http are infrastructure concerns — an application file
  // that needs one is really an adapter and belongs in infrastructure/.
  {
    files: [applicationFiles],
    ignores: applicationIntegrationFiles,
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: applicationZones }],
    },
  },
  // Integration contour: the files above stay checked — only the package
  // facade edge of the zone opens for them (see applicationIntegrationZones
  // in zones.ts); infrastructure/, sibling packages and apps/ stay banned.
  {
    files: applicationIntegrationFiles,
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: applicationIntegrationZones }],
    },
  },
  {
    files: [applicationFiles],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // Cover the class, including newly added node:-only modules;
              // bare names must match the whole specifier, never a segment
              // of a relative path such as ../domain/finding.js.
              regex: `^(?:node:.*|@codescan/.*|${builtinModulePattern})$`,
              message:
                "application/ orchestrates through ports: no Node builtins or sibling packages — I/O and platform APIs live in infrastructure/ (module-import-boundaries).",
            },
          ],
        },
      ],
    },
  },
  // Application globals ban: `process`/`fetch` bypass the import banlist
  // (they are ambient). Ports inject env and transport — the layer must
  // never reach them directly.
  {
    files: [domainFiles, applicationFiles],

    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: [
            "require",
            "module",
            "crypto",
            {
              name: "global",
              message:
                "core domain/application must not reach Node's global platform object — inject capabilities through ports (module-import-boundaries).",
            },
            {
              name: "process",
              message:
                "core domain/application receive platform capabilities through ports — no process.* (module-import-boundaries).",
            },
            {
              name: "fetch",
              message:
                "core domain/application have no transport — HTTP lives behind ports in adapters (module-import-boundaries).",
            },
          ],
          checkGlobalObject: true,
          globalObjects: ["global"],
        },
      ],
    },
  },
  // The package boundary also covers scripts, helpers, barrels and tests.
  {
    files: ["packages/detectors/**/*.{ts,tsx}"],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: detectorPackageZones }],
    },
  },
  // Detector stream isolation: agw/pi/oss/custom are independent adapters.
  {
    files: ["packages/detectors/src/**/*.ts"],

    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": [
        "error",
        {
          zones: [...detectorPackageZones, ...detectorStreamZones, ...detectorSharedZones],
        },
      ],
    },
  },
];
