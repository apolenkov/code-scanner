// Demo service configuration for the code-scanner fixture repo.
// Credentials come from the environment; nothing is hardcoded.

export const SERVICE_BASE_URL = process.env.DEMO_SERVICE_URL ?? "";

export const SERVICE_TOKEN = process.env.DEMO_SERVICE_TOKEN ?? "";

export const SERVICE_TIMEOUT_MS = 2500;
