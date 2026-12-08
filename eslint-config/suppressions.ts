import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import type { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";

import { TEST_CONTOUR_IGNORES } from "./test-contour.ts";

const eslintCommentsPlugin = eslintComments as unknown as ESLint.Plugin;

// Used by the editor and by an independent CLI pass with inline configuration
// disabled. Otherwise a source comment can disable the suppression guard itself.
export const suppressionConfig: Linter.Config = {
  plugins: { "@eslint-community/eslint-comments": eslintCommentsPlugin },
  rules: {
    "@eslint-community/eslint-comments/no-use": [
      "error",
      {
        allow: [
          "eslint-disable",
          "eslint-disable-line",
          "eslint-disable-next-line",
          "eslint-enable",
        ],
      },
    ],
    "@eslint-community/eslint-comments/require-description": [
      "error",
      { ignore: ["eslint-enable"] },
    ],
    "@eslint-community/eslint-comments/no-restricted-disable": [
      "error",
      "@eslint-community/eslint-comments/*",
      "import-x/*",
      "no-restricted-imports",
      "@typescript-eslint/no-restricted-imports",
      "@typescript-eslint/ban-ts-comment",
      "no-restricted-globals",
      "@typescript-eslint/no-explicit-any",
      "@typescript-eslint/no-unsafe-*",
      "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/no-misused-promises",
      "@typescript-eslint/no-non-null-assertion",
      "sonarjs/os-command",
      "sonarjs/no-clear-text-protocols",
      "sonarjs/slow-regex",
      "sonarjs/pseudo-random",
      "sonarjs/hardcoded-secret-signatures",
      "jsx-a11y/*",
      // A component with either of these disabled can no longer be analysed
      // as following the Rules of React.
      "react-hooks/exhaustive-deps",
      "react-hooks/rules-of-hooks",
      "max-lines",
      "max-lines-per-function",
      "complexity",
      "sonarjs/cognitive-complexity",
    ],
  },
};

const typeDirectiveOptions = {
  "ts-check": false,
  "ts-ignore": true,
  "ts-nocheck": true,
  "ts-expect-error": true,
} as const;

export const typeDirectiveConfig: Linter.Config[] = [
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/ban-ts-comment": ["error", typeDirectiveOptions],
    },
  },
  {
    files: [...TEST_CONTOUR_IGNORES],
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          ...typeDirectiveOptions,
          "ts-expect-error": "allow-with-description",
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
];
