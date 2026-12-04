import { isBuiltin } from "node:module";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// A Node built-in reaching a browser bundle is replaced by an empty stub and
// crashes at load time (blank page) while the build still succeeds — fail
// the build at the import instead of shipping it.
const noNodeBuiltins: Plugin = {
  name: "no-node-builtins",
  enforce: "pre",
  resolveId(id, importer) {
    if (isBuiltin(id))
      this.error(
        `browser bundle imports Node built-in "${id}" from ${importer ?? "entry"}`,
      );
    return null;
  },
};

// The dashboard is served by `code-scanner ui` as plain dist/ statics under a
// strict CSP (`default-src 'self'`, no inline scripts) — unlike the viewer it
// must NOT be inlined into a single HTML file.
export default defineConfig({
  plugins: [noNodeBuiltins, react(), tailwindcss()],
  resolve: { conditions: ["source"] },
});
