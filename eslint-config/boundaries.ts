/// <reference types="node" />

import { builtinModules } from "node:module";

import type { Linter } from "eslint";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";

import { TEST_CONTOUR_IGNORES } from "./test-contour.ts";

const builtinModulePattern = builtinModules
  .map((name) => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`))
  .join("|");

// Detector streams are peers: each is an adapter behind the Detector port and
// must not reach into a sibling's internals. Cross-stream imports are legal
// only through the sibling's index.ts barrel, so the boundary stays explicit
// the moment a new edge appears.
const detectorsDir = "packages/detectors/src";
const detectorPackageZones = [
  {
    target: "packages/detectors",
    from: "packages",
    except: ["detectors", "core/src/index.ts"],
    message:
      "detectors consume core through its public index.ts port facade, never another package's internals (module-import-boundaries).",
  },
  {
    target: "packages/detectors",
    from: "apps",
    message:
      "detectors must not import composition-root or UI code from apps/ (module-import-boundaries).",
  },
];
const detectorStreams = ["agw", "pi", "oss", "custom"] as const;
// Non-stream helpers shared by all streams (e.g. shared/http-body.ts) —
// reachable from every stream, itself forbidden from stream internals.
const detectorsSharedDir = "shared";
const detectorStreamZones = detectorStreams.map((stream) => ({
  target: `${detectorsDir}/${stream}`,
  from: detectorsDir,
  except: [
    stream,
    detectorsSharedDir,
    ...detectorStreams
      .filter((sibling) => sibling !== stream)
      .map((sibling) => `${sibling}/index.ts`),
  ],
  message: `detector stream boundary: '${stream}' may reach a sibling stream only through its index.ts barrel, never an internal path (module-import-boundaries).`,
}));
const detectorSharedZones = [
  {
    target: `${detectorsDir}/${detectorsSharedDir}`,
    from: detectorsDir,
    except: [detectorsSharedDir],
    message:
      "shared/ helpers are stream-agnostic: they must not import a stream's internals — move stream-specific logic out of shared/ (module-import-boundaries).",
  },
];

// Onion boundary for packages/core: domain is innermost (no I/O, no node
// builtins, no other layers or packages), application orchestrates through
// ports (no fs/child_process/http — I/O lives in infrastructure/), and
// infrastructure is the only layer allowed to touch them. The `from:
// "packages"` zone shape also bans relative escapes into sibling packages
// (e.g. ../../report/src/...), which the specifier-level ban on @codescan/*
// cannot see.
const domainZones = [
  {
    target: "packages/core/src/domain",
    from: "packages",
    except: ["core/src/domain"],
    message:
      "domain/ is innermost: it may import only within domain/ — never application/, infrastructure/, or another package (module-import-boundaries).",
  },
  {
    target: "packages/core/src/domain",
    from: "apps",
    message:
      "domain/ must not import application code from apps/ (module-import-boundaries).",
  },
];

// CLI layout: the dashboard server in apps/cli/src/ui sits on top of the scan
// and history code, so central/ and pi/ never reach back into it.
const cliZones = [
  {
    target: ["apps/cli/src/central", "apps/cli/src/pi"],
    from: "apps/cli/src/ui",
    message:
      "central/ and pi/ must not import the dashboard server in ui/ (module-import-boundaries).",
  },
];

const applicationZones = [
  {
    target: "packages/core/src/application",
    from: "packages",
    except: ["core/src/domain", "core/src/application"],
    message:
      "application/ consumes domain/ and its own files only — infrastructure/ adapters and sibling packages depend on this layer, not vice versa (module-import-boundaries).",
  },
  {
    target: "packages/core/src/application",
    from: "apps",
    message:
      "application/ must not import composition-root code from apps/ (module-import-boundaries).",
  },
];

// The shared test-contour list lives in test-contour.ts. The specifier-level
// bans below stay in force for tests as well — a domain test still has no
// business spawning a process.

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
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { "import-x": importX },
    rules: { "import-x/no-cycle": "error" },
  },
  // Core domain purity. Two mechanisms: no-restricted-paths zones keep the
  // layer inside domain/ (relative paths), and no-restricted-imports bans
  // node builtins and cross-package specifiers outright — value OR type — so
  // deleting every adapter still leaves a domain that compiles.
  {
    files: ["packages/core/src/domain/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: domainZones }],
    },
  },
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: cliZones }],
    },
  },
  {
    files: ["packages/core/src/domain/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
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
    files: TEST_CONTOUR_IGNORES.map(
      (pattern) => `packages/core/src/domain/${pattern}`,
    ),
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
    files: ["packages/core/src/application/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": ["error", { zones: applicationZones }],
    },
  },
  {
    files: ["packages/core/src/application/**/*.ts"],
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
    files: [
      "packages/core/src/domain/**/*.ts",
      "packages/core/src/application/**/*.ts",
    ],
    ignores: [...TEST_CONTOUR_IGNORES],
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
      "import-x/no-restricted-paths": [
        "error",
        { zones: detectorPackageZones },
      ],
    },
  },
  // Detector stream isolation: agw/pi/oss/custom are independent adapters.
  {
    files: ["packages/detectors/src/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": [
        "error",
        {
          zones: [
            ...detectorPackageZones,
            ...detectorStreamZones,
            ...detectorSharedZones,
          ],
        },
      ],
    },
  },
];
