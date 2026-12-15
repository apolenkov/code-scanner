// Vite build configuration for the single-file portable viewer.
import { isBuiltin } from "node:module";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// A Node built-in reaching a browser bundle is replaced by an empty stub and
// crashes at load time while the build still succeeds — fail the build at
// the import instead of shipping it.
const noNodeBuiltins: Plugin = {
  name: "no-node-builtins",
  enforce: "pre",
  resolveId(id, importer) {
    if (isBuiltin(id)) {
      throw new Error(`browser bundle imports Node built-in "${id}" from ${importer ?? "entry"}`);
    }
    return null;
  },
};

// The viewer ships as one self-contained HTML file: packages/report embeds it
// into the report directory, so every plugin here serves that single-file
// output contract.
export default defineConfig({
  plugins: [noNodeBuiltins, react(), tailwindcss(), viteSingleFile()],
});
