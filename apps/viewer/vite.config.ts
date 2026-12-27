// Vite build configuration for the single-file portable viewer.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

import { browserBuild } from "../../tools/repository/browser-build.ts";

// The viewer ships as one self-contained HTML file: packages/report embeds it
// into the report directory, so every plugin here serves that single-file
// output contract.
export default defineConfig(browserBuild([react(), tailwindcss(), viteSingleFile()]));
