// Shared Vite settings for the dashboard and the portable viewer.
import { isBuiltin } from "node:module";
import { resolve } from "node:path";

import { buildLabel } from "./build-label.ts";

// Node built-ins would be replaced by an empty browser stub. Fail at build time
// instead of shipping a page that crashes at load.
const noNodeBuiltins = {
  name: "no-node-builtins",
  enforce: "pre" as const,
  resolveId(id: string, importer?: string): null {
    if (isBuiltin(id))
      throw new Error(`browser bundle imports Node built-in "${id}" from ${importer ?? "entry"}`);
    return null;
  },
};

interface BrowserBuild<Plugin> {
  readonly define: Record<string, string>;
  readonly plugins: (Plugin | typeof noNodeBuiltins)[];
}

export const browserBuild = <Plugin>(plugins: readonly Plugin[]): BrowserBuild<Plugin> => ({
  define: {
    "import.meta.env.VITE_BUILD_LABEL": JSON.stringify(
      buildLabel(resolve(import.meta.dirname, "../..")),
    ),
  },
  plugins: [noNodeBuiltins, ...plugins],
});
