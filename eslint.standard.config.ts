// Temporary: the current config plus the code standard, used while the code moves to it.
import type { Linter } from "eslint";

import eslintConfig from "./eslint.config.ts";
import { exceptionConfig } from "./eslint-config/exceptions.ts";
import { standardConfig } from "./eslint-config/standard.ts";

// Exception (import-x/no-default-export): ESLint loads a config only by its default export.
const config: Linter.Config[] = [
  ...eslintConfig,
  ...(standardConfig as Linter.Config[]),
  ...exceptionConfig,
];

export default config;
