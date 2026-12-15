import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { main } from "../../main.js";
import { type CliRun, ioOf, makeRepo } from "./scan-outcome.fixture.js";

interface ScanArgsInput {
  readonly repo: string;
  readonly root: string;
  readonly configPath: string;
  readonly extraArgs: readonly string[];
}

const scanArgs = ({ repo, root, configPath, extraArgs }: ScanArgsInput): readonly string[] => [
  "scan",
  repo,
  "--streams",
  "oss",
  "--config",
  configPath,
  "--out",
  join(root, "report"),
  ...extraArgs,
];

export const runScan = async (
  files: Readonly<Record<string, string>>,
  configValue: Readonly<Record<string, unknown>>,
  extraArgs: readonly string[] = [],
): Promise<CliRun> => {
  const { root, repo } = await makeRepo(files);
  const configPath = join(root, "config.json");
  await writeFile(configPath, JSON.stringify(configValue), "utf8");
  const io = ioOf();
  const code = await main([...scanArgs({ repo, root, configPath, extraArgs })], {
    ...io,
    env: {
      PATH: process.env.PATH,
      CODESCAN_HISTORY_PATH: join(root, "history.db"),
    },
  });
  return { code, stderr: io.stderr.join("") };
};
