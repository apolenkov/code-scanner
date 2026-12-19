// Configures Prettier for the whole repository: the shared standard copy (width 100).
import type { Config } from "prettier";

import standard from "./standards/prettier.json" with { type: "json" };

const config: Config = standard;

export default config;
