import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { baseInput } from "./preflight-input.fixture.js";

const OWNER_ONLY_EXECUTABLE = 0o700;

export interface RelativeCommandOutcome {
  readonly issues: string;
  readonly marker: string;
}

interface CommandProbeProject {
  readonly root: string;
  readonly operator: string;
  readonly target: string;
  readonly marker: string;
}

const createProject = async (): Promise<CommandProbeProject> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-preflight-"));
  const operator = join(root, "operator");
  const target = join(root, "target");
  await mkdir(operator);
  await mkdir(target);
  execFileSync("/usr/bin/git", ["init", "--quiet", target]);
  return { root, operator, target, marker: join(root, "marker") };
};

const checkerSource = (marker: string, markerLine: string): string =>
  `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(markerLine)});\n`;

const writeChecker = async (directory: string, name: string, marker: string): Promise<void> => {
  const checker = join(directory, "checker");
  await writeFile(checker, checkerSource(marker, `${name}\n`));
  await chmod(checker, OWNER_ONLY_EXECUTABLE);
};

const checkerProjectCode = (project: CommandProbeProject): string => {
  const input = baseInput({
    targetDir: project.target,
    configDir: project.operator,
    streams: ["checker"],
    customDetectors: [{ id: "checker", kind: "command", command: "./checker", args: [] }],
  });
  return `
        import { runPreflight } from ${JSON.stringify(new URL("../preflight.ts", import.meta.url).href)};
        import { execProbe } from ${JSON.stringify(new URL("../../stream-activity/tool-probe.ts", import.meta.url).href)};
        const report = await runPreflight(${JSON.stringify(input)}, {
          exec: execProbe({ PATH: ${JSON.stringify(process.env.PATH)} }), env: {},
          probeUrl: async () => ({ ok: true }), exists: async (path) => path === ${JSON.stringify(project.target)},
        });
        process.stdout.write(JSON.stringify(report.issues));
      `;
};

const probeProjectIssues = (code: string, target: string): string =>
  execFileSync(
    process.execPath,
    // tsx maps preflight.ts's ./loopback-url.js import to its .ts source;
    // the source condition avoids needing a built @codescan/core.
    [
      "--import",
      import.meta.resolve("tsx"),
      "--conditions=source",
      "--input-type=module",
      "-e",
      code,
    ],
    { cwd: target, encoding: "utf8", timeout: 15_000 },
  );

export const runRelativeCommandProbe = async (): Promise<RelativeCommandOutcome> => {
  const project = await createProject();
  try {
    await forEachSequential(
      [
        [project.operator, "operator"],
        [project.target, "target"],
      ] as const,
      async ([directory, name]) => {
        await writeChecker(directory, name, project.marker);
      },
    );
    const issues = probeProjectIssues(checkerProjectCode(project), project.target);
    const marker = await readFile(project.marker, "utf8");
    return { issues, marker };
  } finally {
    await rm(project.root, { recursive: true, force: true });
  }
};
