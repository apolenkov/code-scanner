/** Env allowlist for child processes (git, gitleaks): the GIT_DIR, GIT_INDEX_FILE,
 * GIT_CONFIG and GITLEAKS_CONFIG families in the user's environment could
 * silently redirect the tool at another repository or config. Locale stays so
 * error messages render. */
const SAFE_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"] as const;

export const safeChildEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    SAFE_ENV_KEYS.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
