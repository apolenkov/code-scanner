// Real scan end to end (gitleaks binary and FIO worker pool): a name check
// that misses its deadline must not hide the secret gitleaks found in the
// same file (spec detector-oss-rules).

import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { main } from "./main.js";

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
const REAL_SCAN_TIMEOUT_MS = 30_000;

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

const git = (args: readonly string[]): void => {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
  execFileSync("git", [...args], { stdio: "ignore" });
};

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

/** Assembled at run time so no token-shaped literal lives in the tree. */
const syntheticToken = (): string => {
  const alphabet = "aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0zC";
  const body = Array.from(
    { length: 36 },
    (_unused, index) => alphabet[(index * 7 + 3) % alphabet.length],
  ).join("");
  return ["gh", "p_", body].join("");
};

describe("scan with a failing name check", () => {
  it(
    "reports the secret, records the failure and exits with 1",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "cli-partial-test-"));
      roots.push(root);
      const repo = join(root, "repo");
      const out = join(root, "report");
      git(["init", "-q", repo]);
      await writeFile(
        join(repo, "config.ts"),
        `export const t = "${syntheticToken()}";\n// Иванов Иван Иванович\n`,
      );
      git(["-C", repo, "add", "."]);
      // 1 ms is shorter than a worker start: the name check always times out.
      const config = join(root, "config.json");
      await writeFile(
        config,
        JSON.stringify({ schemaVersion: 1, fioTaskTimeoutMs: 1 }),
      );

      const code = await main(
        ["scan", repo, "--streams", "oss", "--config", config, "--out", out],
        {
          out: () => undefined,
          err: () => undefined,
          env: {
            PATH: process.env.PATH,
            CODESCAN_HISTORY_PATH: join(root, "history.db"),
          },
          isTty: false,
        },
      );

      expect(code).toBe(1);
      const findings = await readFile(join(out, "findings.json"), "utf8");
      expect(findings).toContain("credential-secret");
      expect(findings).not.toContain(syntheticToken());
      const summary = JSON.parse(
        await readFile(join(out, "summary.json"), "utf8"),
      ) as unknown;
      expect(summary).toMatchObject({
        coverage: { oss: { checked: 0, errors: 1 } },
        diagnostics: [{ code: "oss-fio-timeout", path: "config.ts" }],
      });
      const db = new DatabaseSync(join(out, "findings.db"), { readOnly: true });
      expect(db.prepare("SELECT kind FROM findings").all()).toEqual([
        expect.objectContaining({ kind: "credential-secret" }),
      ]);
      expect(db.prepare("SELECT verdict, error_code FROM files").all()).toEqual(
        [
          expect.objectContaining({
            verdict: "error",
            error_code: "oss-fio-timeout",
          }),
        ],
      );
      db.close();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});
