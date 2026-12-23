import type { Linter } from "eslint";
import { globalIgnores } from "eslint/config";
import unicorn from "eslint-plugin-unicorn";
import unusedImports from "eslint-plugin-unused-imports";

export const sourceIgnoreConfig: Linter.Config = globalIgnores([
  "**/node_modules/**",
  "**/dist/**",
  "**/coverage/**",
  "**/.turbo/**",
  "**/.stryker-tmp/**",
  "**/reports/**",
  "**/.DS_Store",
  "**/*.db",
  "**/*.db-{shm,wal}",
  "**/*.tsbuildinfo",
  "**/projectStructure.cache.json",
  // Reports, caches and local settings of the scanner are private and stay outside Git.
  "**/code-scanner-report-*/**",
  "**/.code-scanner-cache/**",
  "**/.env",
  // Codex/agent-council runtime artifacts are machine-local tools, not repo
  // source; linting them would make local assistant state a product gate.
  ".agents/**",
  ".claude/**",
  ".pi/**",
  ".devin/**",
  ".codegraph/**",
  ".abide/**",
  ".rpiv/**",
  // Git-ignored machine-local trees that carry full repo copies or evidence
  // dumps; linting them OOMs the run on duplicate sources.
  ".devin-artifacts/**",
  ".kilo/**",
  ".worktrees/**",
  // SDD session ledgers and briefs are agent artifacts, not source.
  ".superpowers/**",
  // Session memory of the remember plugin: git-ignored, machine-local.
  ".remember/**",
  // The code of the demo projects carries planted secrets and bad style on
  // purpose; linting it fights its purpose. Their other files follow the
  // folder structure like the rest of the repository.
  "examples/{demo-repo,demo-fixes}/**/*.ts",
  "examples/.demo-work/**",
  // Hash-pinned copy of the shared code standard: the files must match upstream
  // byte for byte, so repository rule layers cannot edit them. Their integrity
  // is verified by `pnpm standards:verify` instead.
  "standards/**",
]);

/** Rules on top of the shared standard; the rules both have live in standards/eslint.ts only. */
export const coreConfig: Linter.Config = {
  files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
  plugins: { unicorn, "unused-imports": unusedImports },
  languageOptions: {
    parserOptions: {
      projectService: {
        // Root configs and tools/types ride tsconfig.json and tools/tsconfig.json via the
        // project service; only package-level config files need the default project.
        allowDefaultProject: ["apps/*/*.config.ts", "packages/*/*.config.ts"],
        maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 32,
      },
    },
  },
  rules: {
    // Curated Unicorn rules only. The complete recommended preset conflicts
    // with typed DOM collections, explicit undefined values, and SVG
    // namespaces.
    "unicorn/escape-case": "error",
    // unicorn/number-literal-case is intentionally NOT enabled: it conflicts
    // with Prettier (the formatter of record). The rule wants UPPERCASE hex
    // digits (0x1F) while Prettier lowercases them (0x1f); since the format
    // pass runs prettier AFTER eslint --fix, every hex literal with a letter
    // digit lands committed-red. Prettier already lowercases the 0x/0b/0o
    // prefix and the `e` exponent, so the rule is redundant apart from the
    // conflicting hex-digit case.
    "unicorn/numeric-separators-style": "error",
    "unicorn/catch-error-name": "error",
    "unicorn/prefer-string-raw": "error",
    "unicorn/prefer-string-replace-all": "error",
    "unicorn/prefer-string-repeat": "error",
    "unicorn/prefer-node-protocol": "error",
    "unicorn/prefer-number-properties": "error",
    "unicorn/consistent-existence-index-check": "error",
    "unicorn/prefer-includes": "error",
    "unicorn/prefer-dom-node-append": "error",
    "unicorn/dom-node-dataset": "error",
    "unicorn/prefer-optional-catch-binding": "error",
    "unicorn/prefer-set-has": "error",
    "unicorn/explicit-length-check": "error",
    "unicorn/no-lonely-if": "error",
    "unicorn/no-unnecessary-nested-ternary": "error",
    "unicorn/no-useless-fallback-in-spread": "error",
    "unicorn/consistent-date-clone": "error",
    "unicorn/no-unnecessary-array-splice-count": "error",
    "unicorn/prefer-type-error": "error",
    "unicorn/require-css-escape": "error",
    "unicorn/filename-case": ["error", { case: "kebabCase" }],
    "unused-imports/no-unused-vars": "error",
    "unused-imports/no-unused-imports": "error",
    "prefer-template": "error",
    // Async callbacks must await inside try, so the catch sees the rejection.
    "@typescript-eslint/return-await": "error",
    "@typescript-eslint/no-unnecessary-type-conversion": "error",
    "@typescript-eslint/no-useless-default-assignment": "error",
    // `max-lines` counts real code lines only. Only tests and test harnesses
    // are exempt (overrides.ts).
    "max-lines": ["error", { max: 250, skipBlankLines: true, skipComments: true }],
  },
};
