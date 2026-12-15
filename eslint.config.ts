import type { Linter } from "eslint";
import { projectStructureParser, projectStructurePlugin } from "eslint-plugin-project-structure";

import { boundaryConfig } from "./eslint-config/boundaries.ts";
import { coreConfig } from "./eslint-config/core.ts";
import { exceptionConfig } from "./eslint-config/exceptions.ts";
import { immutabilityConfig } from "./eslint-config/immutability.ts";
import { jsdocConfig } from "./eslint-config/jsdoc.ts";
import { overrideConfig } from "./eslint-config/overrides.ts";
import { sonarjsConfig } from "./eslint-config/sonarjs.ts";
import { standardConfig } from "./eslint-config/standard.ts";
import { suppressionConfig, typeDirectiveConfig } from "./eslint-config/suppressions.ts";
import { folderStructureConfig } from "./folder-structure.config.ts";

// Folder tree and file naming are checked by eslint-plugin-project-structure; the rule needs
// the project structure parser so ESLint visits every TypeScript file of the tree.
const projectStructureConfig: Linter.Config[] = [
  {
    files: ["**/*.ts", "**/*.tsx"],
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "examples/**",
      "docs/**",
      "openspec/**",
    ],
    languageOptions: { parser: projectStructureParser },
    plugins: { "project-structure": projectStructurePlugin },
    rules: { "project-structure/folder-structure": ["error", folderStructureConfig] },
  },
];

const eslintConfig: Linter.Config[] = [
  ...projectStructureConfig,
  ...coreConfig,
  sonarjsConfig,
  ...jsdocConfig,
  ...boundaryConfig,
  ...immutabilityConfig,
  suppressionConfig,
  ...typeDirectiveConfig,
  ...overrideConfig,
  ...(standardConfig as Linter.Config[]),
  ...exceptionConfig,
];

export default eslintConfig;
