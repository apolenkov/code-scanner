// Demo auth example. The token is read from the environment — the fake
// PAT-shaped value that used to be hardcoded here was removed.

export const DEMO_GITHUB_TOKEN = process.env.DEMO_TOKEN ?? "";

export const demoAuthHeader = (): Record<string, string> => ({
  authorization: `token ${DEMO_GITHUB_TOKEN}`,
});
