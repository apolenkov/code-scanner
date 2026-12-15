// Repository-anchored paths and fixture constants for the demo command.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEMO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DEMO_WORK_ROOT = join(DEMO_ROOT, "examples/.demo-work");
export const DEMO_CLI_PATH = join(DEMO_ROOT, "apps/cli/dist/apps/cli/src/cli.js");
export const DEMO_DOMAIN_FILE = join(DEMO_ROOT, "examples/demo-domains.txt");
export const DEMO_ENV_FILE = join(DEMO_ROOT, ".env");
export const DEMO_EXPECTED_FILE_COUNT = 26;
