// Builds the self-contained release archive code-scanner-<version>.tgz:
// `pnpm deploy --prod` of @codescan/cli (built dist, dashboard, viewer, Pi
// profile and production node_modules) plus VERSION and bin/code-scanner, and
// its checksum file code-scanner-<version>.tgz.sha256.
// Needs `pnpm build` first. Usage: node tools/release-tarball.ts (writes to
// dist/release; the path is fixed so a typo cannot make the script erase
// something else) and node tools/release-tarball.ts verify <archive>, which
// inspects the archive and runs it from a temp dir outside the repository.
// When HEAD carries a tag, it must equal v<version>.
import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = "dist/apps/cli/src/cli.js";
const EXECUTABLE = 0o755;
/** Output directory, relative to the repository root. */
export const RELEASE_DIR = "dist/release";

/** Paths that must never ship: secrets, VCS data, local state, reports. */
const FORBIDDEN: readonly RegExp[] = [
  /(^|\/)\.env(\.|\/|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.worktrees(\/|$)/,
  /code-scanner-report-/,
  /\.db(-wal|-shm)?$/,
  /pi-profile\/(auth|models-store)\.json$/,
  /(^|\/)sessions(\/|$)/,
];

/** Archive entries that match a forbidden path. */
export const forbiddenEntries = (entries: readonly string[]): string[] =>
  entries.filter((entry) => FORBIDDEN.some((re) => re.test(entry)));

export const releaseName = (version: string): string =>
  `code-scanner-${version}`;

export interface VersionInputs {
  /** version of the root package.json */
  readonly root: string;
  /** version of apps/cli/package.json: the release version */
  readonly cli: string;
  /** what the built CLI prints for --version (CLI_VERSION) */
  readonly cliVersion: string;
  /** tag pointing at HEAD; undefined when the commit is not tagged */
  readonly tag?: string | undefined;
}

/** Human-readable problems; an empty list means the release may be built. */
export const checkVersions = (v: VersionInputs): string[] => [
  ...(v.root === v.cli
    ? []
    : [`root package.json is ${v.root}, apps/cli/package.json is ${v.cli}`]),
  ...(v.cliVersion === v.cli
    ? []
    : [`CLI_VERSION is ${v.cliVersion}, apps/cli/package.json is ${v.cli}`]),
  ...(v.tag === undefined || v.tag === "" || v.tag === `v${v.cli}`
    ? []
    : [`tag is ${v.tag}, expected v${v.cli}`]),
];

const readVersion = (path: string): string => {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  const version =
    typeof parsed === "object" && parsed !== null && "version" in parsed
      ? parsed.version
      : undefined;
  if (typeof version !== "string") throw new TypeError(`${path}: no version`);
  return version;
};

/** Deploys the CLI into `root` and adds VERSION and bin/code-scanner; returns the wrapper path. */
const stage = (repo: string, root: string, version: string): string => {
  execFileSync(
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- release runs where pnpm is on the operator PATH; no shell, fixed arguments.
    "pnpm",
    ["--filter", "@codescan/cli", "deploy", "--prod", root],
    {
      cwd: repo,
      stdio: "inherit",
    },
  );
  // Drop deploy bookkeeping: it is not needed at runtime and names build paths.
  for (const junk of [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "node_modules/.modules.yaml",
    "node_modules/.pnpm/lock.yaml",
    "node_modules/.pnpm-workspace-state-v1.json",
  ]) {
    rmSync(join(root, junk), { force: true });
  }

  // `dependencies` hold file:// URLs of the build machine; node does not read them.
  const manifest = join(root, "package.json");
  const parsed = JSON.parse(readFileSync(manifest, "utf8")) as Record<
    string,
    unknown
  >;
  writeFileSync(
    manifest,
    `${JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== "dependencies")), undefined, 2)}\n`,
  );

  mkdirSync(join(root, "bin"));
  const wrapper = join(root, "bin/code-scanner");
  writeFileSync(
    wrapper,
    `#!/bin/sh\nexec node "$(dirname "$0")/../${CLI_ENTRY}" "$@"\n`,
  );
  chmodSync(wrapper, EXECUTABLE);
  writeFileSync(join(root, "VERSION"), `${version}\n`);
  return wrapper;
};

/** Tag pointing at HEAD; undefined when the commit is not tagged. */
const tagAtHead = (repo: string): string | undefined => {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- git from the operator PATH; no shell, fixed arguments.
    const tag = execFileSync("git", ["describe", "--tags", "--exact-match"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return tag === "" ? undefined : tag;
  } catch {
    // No tag on HEAD, no git, or not a repository: skip the tag comparison.
    return undefined;
  }
};

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const main = (repo: string = REPO): void => {
  const outDir = resolve(repo, RELEASE_DIR);
  const version = readVersion(join(repo, "apps/cli/package.json"));
  const name = releaseName(version);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const wrapper = stage(repo, join(outDir, name), version);

  const cliVersion = execFileSync(wrapper, ["--version"], {
    encoding: "utf8",
  }).trim();
  const problems = checkVersions({
    root: readVersion(join(repo, "package.json")),
    cli: version,
    cliVersion,
    tag: tagAtHead(repo),
  });
  if (problems.length > 0) {
    console.error(`release-tarball: ${problems.join("; ")}`);
    process.exit(1);
  }

  const archive = join(outDir, `${name}.tgz`);
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- system tar from PATH, no shell, fixed arguments.
  execFileSync("tar", ["-czf", archive, "-C", outDir, name], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  // The `shasum -a 256` format with the bare file name, so that the pair checks
  // out in whatever directory it was downloaded to.
  const digest = hash("sha256", readFileSync(archive));
  writeFileSync(`${archive}.sha256`, `${digest}  ${name}.tgz\n`);
  console.log(`release-tarball: ${archive}`);
};

const run = (
  file: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
) => spawnSync(file, args, { cwd, env, encoding: "utf8" });

const must = (
  result: ReturnType<typeof run>,
  expected: number,
  what: string,
): string => {
  if (result.status !== expected) {
    throw new Error(
      `${what}: exit ${String(result.status)} (expected ${String(expected)})\n${result.stdout}${result.stderr}`,
    );
  }
  return `${result.stdout}${result.stderr}`;
};

/** A throwaway git repository holding one synthetic secret. */
const makeFixture = (tmp: string, env: NodeJS.ProcessEnv): string => {
  const fixture = join(tmp, "fixture");
  mkdirSync(fixture);
  // Assembled at runtime so this file itself carries no secret-shaped literal.
  const token = ["ghp", "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bD1fH3jL5"].join("_");
  writeFileSync(join(fixture, "token.txt"), `token = "${token}"\n`);
  const ident = [
    "-c",
    "user.name=release",
    "-c",
    "user.email=r@example.invalid",
  ];
  must(run("git", ["init", "-q"], fixture, env), 0, "git init");
  must(run("git", ["add", "."], fixture, env), 0, "git add");
  must(
    run("git", [...ident, "commit", "-qm", "fixture"], fixture, env),
    0,
    "git commit",
  );
  return fixture;
};

/** Runs the unpacked CLI on the fixture. */
const smoke = (tmp: string, name: string): void => {
  const env = {
    ...process.env,
    HOME: tmp,
    CODESCAN_HISTORY_PATH: join(tmp, "history.db"),
  };
  const fixture = makeFixture(tmp, env);
  const cli = join(tmp, name, "bin/code-scanner");
  const expected = readFileSync(join(tmp, name, "VERSION"), "utf8").trim();
  const version = must(
    run(cli, ["--version"], tmp, env),
    0,
    "--version",
  ).trim();
  if (version !== expected)
    throw new Error(`--version is ${version}, VERSION is ${expected}`);
  const scan = must(
    run(
      cli,
      ["scan", fixture, "--streams", "oss", "--out", join(tmp, "report")],
      tmp,
      env,
    ),
    1,
    "scan of the synthetic fixture (exit 1 = finding)",
  );
  if (!scan.includes("1 finding"))
    throw new Error(`scan did not report the finding:\n${scan}`);
  console.log(
    `release-tarball: verified ${name} (--version ${version}, scan found 1 finding)`,
  );
};

/** Checks the archive contents, then runs it from a temp dir outside the repository. */
export const verify = (archive: string): void => {
  const listing = must(
    run("tar", ["tzf", resolve(archive)], tmpdir(), process.env),
    0,
    "tar tzf",
  );
  const entries = listing.split("\n").filter((line) => line !== "");
  const bad = forbiddenEntries(entries);
  if (bad.length > 0)
    throw new Error(`forbidden paths in the archive:\n${bad.join("\n")}`);
  const name = entries[0]?.split("/")[0];
  if (name === undefined) throw new Error("the archive is empty");

  const tmp = mkdtempSync(join(tmpdir(), "code-scanner-verify-"));
  try {
    must(
      run("tar", ["xzf", resolve(archive), "-C", tmp], tmp, process.env),
      0,
      "tar xzf",
    );
    smoke(tmp, name);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

/** Dispatches the command line (without node and script); returns the exit code. */
export const cli = (argv: readonly string[], repo: string = REPO): number => {
  try {
    if (argv[0] === "verify" && argv[1] !== undefined) {
      verify(argv[1]);
    } else if (argv.length === 0) {
      main(repo);
    } else {
      throw new Error(
        "usage: release-tarball.ts | release-tarball.ts verify <archive>",
      );
    }
    return 0;
  } catch (error) {
    console.error(
      `release-tarball: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = cli(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}
