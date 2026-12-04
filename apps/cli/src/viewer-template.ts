// Viewer template resolution (spec catalog-report): the report embeds the
// viewer's single-file build (apps/viewer/dist/index.html). The importing
// module sits at different depths per layout — dev (apps/cli/src), emitted
// (apps/cli/dist/apps/cli/src, because tsconfig rootDir is the repo root)
// or a packed dist — so the template is searched over candidate locations
// instead of one fixed relative path. `pnpm build` additionally copies the
// file to dist/viewer/index.html (scripts/copy-viewer-html.ts) so the
// emitted tree is self-contained.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** Template locations relative to the importing module's URL:
 * 1. dev: apps/cli/src → apps/viewer/dist/index.html
 * 2. emitted, self-contained: apps/cli/dist/apps/cli/src →
 *    apps/cli/dist/viewer/index.html (the copied asset)
 * 3. emitted inside the monorepo without the copy step:
 *    apps/cli/dist/apps/cli/src → apps/viewer/dist/index.html
 * @public exported for candidate-path tests */
export const htmlTemplateCandidates = (moduleUrl: string): readonly string[] =>
  [
    "../../viewer/dist/index.html",
    "../../../viewer/index.html",
    "../../../../../viewer/dist/index.html",
  ].map((relative) => fileURLToPath(new URL(relative, moduleUrl)));

/** First existing candidate; undefined when the template is absent.
 * @public exported for candidate-path tests */
export const resolveHtmlTemplatePath = (
  moduleUrl: string,
): string | undefined =>
  htmlTemplateCandidates(moduleUrl).find((path) => existsSync(path));

/** Reads the built viewer index.html — the report's HTML shell. A missing
 * template is an infra error (exit 2 at the main boundary). */
export const loadHtmlTemplate = async (): Promise<string> => {
  const path = resolveHtmlTemplatePath(import.meta.url);
  if (path === undefined) {
    throw new Error(
      "viewer template not found — run `pnpm --filter @codescan/viewer build` first",
    );
  }
  // Catch on the read: a template removed between the candidate check and
  // the read would otherwise surface as a raw ENOENT.
  return readFile(path, "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        "viewer template not found — run `pnpm --filter @codescan/viewer build` first",
        { cause: error },
      );
    }
    throw error;
  });
};
