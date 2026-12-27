import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { browserBuild } from "../../tools/repository/browser-build.ts";

// The dashboard is served by `code-scanner ui` as plain dist/ statics under a
// strict CSP (`default-src 'self'`, no inline scripts) — unlike the viewer it
// must NOT be inlined into a single HTML file.
export default defineConfig({
  ...browserBuild([react(), tailwindcss()]),
  resolve: { conditions: ["browser", "source"] },
});
