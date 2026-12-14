import type { Linter } from "eslint";

import { boundaryConfig } from "./eslint-config/boundaries.ts";
import { coreConfig } from "./eslint-config/core.ts";
import { exceptionConfig } from "./eslint-config/exceptions.ts";
import { immutabilityConfig } from "./eslint-config/immutability.ts";
import { jsdocConfig } from "./eslint-config/jsdoc.ts";
import { overrideConfig } from "./eslint-config/overrides.ts";
import { sonarjsConfig } from "./eslint-config/sonarjs.ts";
import { suppressionConfig, typeDirectiveConfig } from "./eslint-config/suppressions.ts";

const eslintConfig: Linter.Config[] = [
  ...coreConfig,
  sonarjsConfig,
  ...jsdocConfig,
  ...boundaryConfig,
  ...immutabilityConfig,
  suppressionConfig,
  ...typeDirectiveConfig,
  ...overrideConfig,
  ...exceptionConfig,
];

export default eslintConfig;
