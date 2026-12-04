// Copies the built dashboard bundle into dist/dashboard/ so the emitted cli
// tree resolves it at runtime (see uiStaticDirCandidates in
// src/ui-static.ts). Invoked as the compiled file
// (dist/apps/cli/scripts/copy-dashboard-dist.js) by `pnpm build`. Fails when
// the dashboard is not built: the devDependency edge makes `pnpm -r build`
// build it first.
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Emitted at <pkg>/dist/apps/cli/scripts/ — four levels up is the package
// root regardless of the invoking cwd.
const packageRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const source = join(packageRoot, "../dashboard/dist");
const target = join(packageRoot, "dist/dashboard");

if (existsSync(source)) {
  // Replace rather than merge: a rebuilt dashboard may have dropped hashed
  // assets, and stale files must not survive into the packed cli. The swap
  // goes through a staging directory and a rename so a failed copy
  // (permission, disk full, interrupted build) leaves the previous bundle
  // intact instead of deleting it first.
  const staging = mkdtempSync(join(dirname(target), ".dashboard-staging-"));
  try {
    cpSync(source, staging, { recursive: true });
    rmSync(target, { recursive: true, force: true });
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  console.log(`copy-dashboard-dist: copied ${source}`);
} else {
  // Hard failure: a CLI built without this copy passes its own tests but
  // ships without the asset (`pnpm build` orders it after the UI apps via
  // the devDependency edge in apps/cli/package.json).
  throw new Error(
    `copy-dashboard-dist: ${source} missing — build @codescan/dashboard first`,
  );
}
