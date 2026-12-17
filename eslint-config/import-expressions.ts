import type { Linter } from "eslint";

import { namedColorRestriction } from "./core.ts";

// Mocked adapters load after their doubles are installed or refer to external types.
export const detectorImportTests = [
  "packages/detectors/src/agw/agw-transport/agw.detector.test.ts",
  "packages/detectors/src/oss/corp-toml/corp-toml.test.ts",
  "packages/detectors/src/oss/gitleaks-exec/gitleaks-report.test.ts",
  "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter-encoding.test.ts",
  "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.fs-mock.fixture.ts",
  "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.test.ts",
  "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks-tmp-sweep.test.ts",
  "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.adapter-failures.test.ts",
  "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.adapter-scan-dir.test.ts",
  "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.adapter.fs-mock.fixture.ts",
  "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.adapter.test.ts",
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
  {
    files: ["packages/detectors/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", namedColorRestriction, relativeDetectorTypeRestriction],
    },
  },
  // The normal and guard passes both disable inline configuration, so the
  // CLI inline type cannot be hidden behind a local suppression.
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", namedColorRestriction, ...cliImportFormRestrictions],
    },
  },
  {
    files: ["packages/core/src/{domain,application}/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", namedColorRestriction, ...importExpressionRestrictions],
    },
  },
  {
    files: ["packages/detectors/src/**/*.ts"],
    // These mocks load modules after installing doubles or use external type queries.
    ignores: detectorImportTests,
    rules: {
      "no-restricted-syntax": ["error", namedColorRestriction, ...importExpressionRestrictions],
    },
  },
];
