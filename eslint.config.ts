import vitest from "@vitest/eslint-plugin";
import type { Linter } from "eslint";

import { boundaryConfig } from "./eslint-config/boundaries.ts";
import { coreConfig, sourceIgnoreConfig } from "./eslint-config/core.ts";
import { exceptionConfig } from "./eslint-config/exceptions.ts";
import { immutabilityConfig } from "./eslint-config/immutability.ts";
import { jsdocConfig } from "./eslint-config/jsdoc.ts";
import { overrideConfig } from "./eslint-config/overrides.ts";
import { sonarjsConfig } from "./eslint-config/sonarjs.ts";
import { stricterConfig } from "./eslint-config/standard.ts";
import { suppressionConfig, typeDirectiveConfig } from "./eslint-config/suppressions.ts";
import { standardEslintConfig } from "./standards/eslint.ts";
import { layoutConfig } from "./standards/layout.ts";

const rootDir = import.meta.dirname;

const eslintConfig: Linter.Config[] = [
  sourceIgnoreConfig,
  sonarjsConfig,
  ...layoutConfig({ rootDir }),
  ...standardEslintConfig({ rootDir, vitest }),
  coreConfig,
  ...stricterConfig,
  ...immutabilityConfig,
  ...jsdocConfig,
  ...boundaryConfig,
  suppressionConfig,
  ...typeDirectiveConfig,
  ...overrideConfig,
  ...exceptionConfig,
];

export default eslintConfig;
