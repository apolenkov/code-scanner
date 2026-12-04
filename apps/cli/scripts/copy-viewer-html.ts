// Copies the built single-file viewer into dist/viewer/ so the emitted cli
// tree resolves it at runtime (see htmlTemplateCandidates in
// src/viewer-template.ts). Invoked as the compiled file
// (dist/apps/cli/scripts/copy-viewer-html.js) by `pnpm build`. Fails when
// the viewer is not built: the devDependency edge makes `pnpm -r build`
// build it first.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Emitted at <pkg>/dist/apps/cli/scripts/ — four levels up is the package
// root regardless of the invoking cwd.
const packageRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const source = join(packageRoot, "../viewer/dist/index.html");
const target = join(packageRoot, "dist/viewer/index.html");

if (existsSync(source)) {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  console.log(`copy-viewer-html: copied ${source}`);
} else {
  // Hard failure: a CLI built without this copy passes its own tests but
  // ships without the asset (`pnpm build` orders it after the UI apps via
  // the devDependency edge in apps/cli/package.json).
  throw new Error(
    `copy-viewer-html: ${source} missing — build @codescan/viewer first`,
  );
}
