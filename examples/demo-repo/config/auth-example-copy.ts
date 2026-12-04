// Demo auth example. The value below mimics a GitHub personal access
// token format but is FAKE: its body is a repeated placeholder fragment,
// it was never issued and it authenticates nowhere. It exists so the
// demo scan shows a real secret-engine detection on synthetic material.

export const DEMO_GITHUB_TOKEN = "@@DEMO_GITHUB_TOKEN@@";

export const demoAuthHeader = (): Record<string, string> => ({
  authorization: `token ${DEMO_GITHUB_TOKEN}`,
});
