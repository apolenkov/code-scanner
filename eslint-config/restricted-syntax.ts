// Lists for no-restricted-syntax. Flat config replaces the options of a rule rather than merging
// them, so every layer repeats the list of the shared standard and adds its own bans.
import type { Linter } from "eslint";

import { testSyntaxRules } from "../standards/test-syntax.ts";

export interface SyntaxRestriction {
  readonly selector: string;
  readonly message: string;
}

interface SyntaxLayer {
  readonly files: readonly string[];
  readonly ignores?: readonly string[];
  readonly restrictions?: readonly SyntaxRestriction[];
}

const testFiles = ["**/*.test.*", "**/*.spec.*", "**/*.check.*"] as const;

const namedExportRestriction: SyntaxRestriction = {
  selector: "ExportDefaultDeclaration",
  message: "Use a named export.",
};

/** Bans of every file, also of the settings that need a default export. */
export const settingsRestrictions: readonly SyntaxRestriction[] = [
  // A color literal inside a function hides what the value means and repeats the
  // palette across call sites; give each color one named constant instead.
  {
    selector:
      ":matches(FunctionDeclaration, ArrowFunctionExpression) Literal[value=/^#[0-9a-fA-F]{3,8}$/]",
    message: "Use a named constant for colors.",
  },
  // Stricter than the standard, which allows `value == null`.
  {
    selector: "BinaryExpression[operator=/^[!=]=$/]",
    message: "Compare with === or !==, also with null.",
  },
];

/** One layer of the source tree: its working code, then its tests, which also follow the shared bans for tests. */
export const restrictSyntax = ({
  files,
  ignores = [],
  restrictions = [],
}: SyntaxLayer): Linter.Config[] => {
  const code = [namedExportRestriction, ...settingsRestrictions, ...restrictions];
  return [
    {
      files: [...files],
      ignores: [...ignores],
      rules: { "no-restricted-syntax": ["error", ...code] },
    },
    {
      files: files.flatMap((pattern) => testFiles.map((test) => [pattern, test])),
      ignores: [...ignores],
      rules: { "no-restricted-syntax": ["error", ...code, ...testSyntaxRules] },
    },
  ];
};

// Mocked adapters load after their doubles are installed or refer to external types.
export const detectorImportTests = [
  "packages/detectors/src/agw/agw.detector.test.ts",
  "packages/detectors/src/oss/gitleaks-run/corp-toml.test.ts",
  "packages/detectors/src/oss/gitleaks-report/gitleaks-report.test.ts",
  "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter-encoding.test.ts",
  "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter.fs-mock.fixture.ts",
  "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter.test.ts",
  "packages/detectors/src/oss/gitleaks/gitleaks-tmp-sweep.test.ts",
  "packages/detectors/src/oss/gitleaks/gitleaks.adapter-failures.test.ts",
  "packages/detectors/src/oss/gitleaks/gitleaks.adapter-scan-dir.test.ts",
  "packages/detectors/src/oss/gitleaks/gitleaks.adapter.fs-mock.fixture.ts",
  "packages/detectors/src/oss/gitleaks/gitleaks.adapter.test.ts",
  "packages/detectors/src/pi/pi-detector/pi.detector-contract.test.ts",
  "packages/detectors/src/pi/pi-detector/pi.detector-process-failures.test.ts",
  "packages/detectors/src/pi/pi-detector/pi.detector-windows.test.ts",
  "packages/detectors/src/pi/pi-detector/pi.detector.fs-mock.fixture.ts",
  "packages/detectors/src/pi/pi-detector/pi.detector.test.ts",
  "packages/detectors/src/pi/pi.adapter.test.ts",
];

// Architectural imports must use statically checked declarations, including
// type imports. Inline/dynamic imports bypass the boundary rule visitors.
export const importExpressionRestrictions = [
  {
    selector: "ImportExpression",
    message: "Use static import declarations checked by module-import-boundaries, never import().",
  },
  {
    selector: "TSImportType",
    message:
      "Use named import type declarations checked by module-import-boundaries, never inline import types.",
  },
];

// apps/cli/src/central and pi keep out of ui/ through an import-x zone; a
// relative inline import type or an import = require() would slip past it.
export const cliImportFormRestrictions = [
  {
    selector: String.raw`TSImportType[source.value=/^\./]`,
    message:
      "Use static import type declarations for relative CLI imports so module-import-boundaries can check them.",
  },
  {
    selector: 'TSImportEqualsDeclaration[moduleReference.type="TSExternalModuleReference"]',
    message:
      "Use static import declarations, not import = require(), so module-import-boundaries can check them.",
  },
];

export const relativeDetectorTypeRestriction = {
  selector: String.raw`TSImportType[source.value=/^\./]`,
  message:
    "Use static import type declarations for relative detector imports so module-import-boundaries can check them.",
};

export const importExpressionConfig: Linter.Config[] = [
  ...restrictSyntax({
    files: ["packages/detectors/**/*.{ts,tsx}"],
    // Vitest loads its settings only by their default export.
    ignores: ["packages/detectors/vitest.mutation.config.ts"],
    restrictions: [relativeDetectorTypeRestriction],
  }),
  // The normal and guard passes both disable inline configuration, so the
  // CLI inline type cannot be hidden behind a local suppression.
  ...restrictSyntax({
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    restrictions: cliImportFormRestrictions,
  }),
  ...restrictSyntax({
    files: ["packages/core/src/{domain,application}/**/*.ts"],
    restrictions: importExpressionRestrictions,
  }),
  ...restrictSyntax({
    files: ["packages/detectors/src/**/*.ts"],
    // These mocks load modules after installing doubles or use external type queries.
    ignores: detectorImportTests,
    restrictions: importExpressionRestrictions,
  }),
];
