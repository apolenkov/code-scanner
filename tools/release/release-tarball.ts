// Builds the self-contained release archive code-scanner-<version>.tgz:
// `pnpm deploy --prod` of @codescan/cli (built dist, dashboard, viewer, Pi
// profile and production node_modules) plus LICENSE, VERSION and bin/code-scanner, and
// its checksum file code-scanner-<version>.tgz.sha256.
// Needs `pnpm build` first. Usage: node tools/release/release-tarball.ts (writes to
// dist/release; the path is fixed so a typo cannot make the script erase
// something else) and node tools/release/release-tarball.ts verify <archive>, which
// inspects the archive and runs it from a temp dir outside the repository.
// When HEAD carries a tag, it must equal v<version>.
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkTarHeaders, forbiddenEntries, homePathEntries } from "./release-archive-check.ts";
import { commitTime, must, run, stampTree, tagAtHead, writeArchive } from "./release-process.ts";

const CLI_ENTRY = "dist/apps/cli/src/cli.js";
const EXECUTABLE = 0o755;
/** Copies, not hard links: the staged files get their own dates. */
const DEPLOY_FLAGS = ["--prod", "--config.package-import-method=clone-or-copy"];
/** Output directory, relative to the repository root. */
export const RELEASE_DIR = "dist/release";
export const releaseName = (version: string): string => `code-scanner-${version}`;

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

const removeDeployJunk = (root: string): void => {
  [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "node_modules/.modules.yaml",
    "node_modules/.pnpm/lock.yaml",
    "node_modules/.pnpm-workspace-state-v1.json",
  ].forEach((junk) => {
    rmSync(join(root, junk), { force: true });
  });
};

const trimDeployManifest = (root: string): void => {
  // `dependencies` hold file:// URLs of the build machine; node does not read them.
  const manifest = join(root, "package.json");
  const parsed = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
  writeFileSync(
    manifest,
    `${JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== "dependencies")), undefined, 2)}\n`,
  );
};

const writeReleaseWrapper = (root: string, version: string): string => {
  mkdirSync(join(root, "bin"));
  const wrapper = join(root, "bin/code-scanner");
  writeFileSync(wrapper, `#!/bin/sh\nexec node "$(dirname "$0")/../${CLI_ENTRY}" "$@"\n`);
  chmodSync(wrapper, EXECUTABLE);
  writeFileSync(join(root, "VERSION"), `${version}\n`);
  return wrapper;
};

/** Deploys the CLI into `root` and adds LICENSE, VERSION and bin/code-scanner; returns the wrapper. */
const stage = (repo: string, root: string, version: string): string => {
  execFileSync("pnpm", ["--filter", "@codescan/cli", "deploy", ...DEPLOY_FLAGS, root], {
    cwd: repo,
    stdio: "inherit",
  });
  // Drop deploy bookkeeping: it is not needed at runtime and names build paths.
  removeDeployJunk(root);
  trimDeployManifest(root);
  // Packages carry no license file of their own: the archive ships the repository one.
  copyFileSync(join(repo, "LICENSE"), join(root, "LICENSE"));
  return writeReleaseWrapper(root, version);
};

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Stops the release when the package, the built CLI and the tag name different versions. */
const requireSameVersions = (repo: string, version: string, wrapper: string): void => {
  const cliVersion = execFileSync(wrapper, ["--version"], { encoding: "utf8" }).trim();
  const problems = checkVersions({
    root: readVersion(join(repo, "package.json")),
    cli: version,
    cliVersion,
    tag: tagAtHead(repo),
  });
  if (problems.length === 0) return;
  console.error(`release-tarball: ${problems.join("; ")}`);
  process.exit(1);
};

export const main = (repo: string = REPO): void => {
  const outDir = resolve(repo, RELEASE_DIR);
  const version = readVersion(join(repo, "apps/cli/package.json"));
  const name = releaseName(version);
  const commitSeconds = commitTime(repo);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const staged = join(outDir, name);
  requireSameVersions(repo, version, stage(repo, staged, version));

  stampTree(staged, commitSeconds);
  const archive = join(outDir, `${name}.tgz`);
  writeArchive(outDir, name, archive);
  // The `shasum -a 256` format with the bare file name, so that the pair checks
  // out in whatever directory it was downloaded to.
  const digest = hash("sha256", readFileSync(archive));
  writeFileSync(`${archive}.sha256`, `${digest}  ${name}.tgz\n`);
  console.log(`release-tarball: ${archive}`);
};

/** A throwaway git repository holding one synthetic secret. */
const makeFixture = (tmp: string, env: NodeJS.ProcessEnv): string => {
  const fixture = join(tmp, "fixture");
  mkdirSync(fixture);
  // Assembled at runtime so this file itself carries no secret-shaped literal.
  const token = ["ghp", "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bD1fH3jL5"].join("_");
  writeFileSync(join(fixture, "token.txt"), `token = "${token}"\n`);
  const ident = ["-c", "user.name=release", "-c", "user.email=r@example.invalid"];
  must(run("git", ["init", "-q"], { cwd: fixture, env }), 0, "git init");
  must(run("git", ["add", "."], { cwd: fixture, env }), 0, "git add");
  must(run("git", [...ident, "commit", "-qm", "fixture"], { cwd: fixture, env }), 0, "git commit");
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
  const version = must(run(cli, ["--version"], { cwd: tmp, env }), 0, "--version").trim();
  if (version !== expected) throw new Error(`--version is ${version}, VERSION is ${expected}`);
  const scan = must(
    run(cli, ["scan", fixture, "--streams", "oss", "--out", join(tmp, "report")], {
      cwd: tmp,
      env,
    }),
    1,
    "scan of the synthetic fixture (exit 1 = finding)",
  );
  if (!scan.includes("1 finding")) throw new Error(`scan did not report the finding:\n${scan}`);
  console.log(`release-tarball: verified ${name} (--version ${version}, scan found 1 finding)`);
};

const assertArchiveEntries = (entries: readonly string[]): void => {
  const bad = forbiddenEntries(entries);
  if (bad.length > 0) throw new Error(`forbidden paths in the archive:\n${bad.join("\n")}`);
  const home = homePathEntries(entries);
  if (home.length > 0)
    throw new Error(
      `${String(home.length)} ${home.length === 1 ? "entry contains" : "entries contain"} a build path under a home folder; the release must be built from a temporary directory`,
    );
};

const assertArchiveHeaders = (archive: string): void => {
  const headerErrors = checkTarHeaders(readFileSync(archive));
  if (headerErrors.length > 0)
    throw new Error(`unsafe tar headers in the archive:\n${headerErrors.join("\n")}`);
};

const archiveName = (entries: readonly string[]): string => {
  const name = entries[0]?.split("/")[0];
  if (name === undefined) throw new Error("the archive is empty");
  return name;
};

/** Checks the archive contents, then runs it from a temp dir outside the repository. */
export const verify = (archive: string): void => {
  const listing = must(
    run("tar", ["tzf", resolve(archive)], { cwd: tmpdir(), env: process.env }),
    0,
    "tar tzf",
  );
  const entries = listing.split("\n").filter((line) => line !== "");
  assertArchiveEntries(entries);
  assertArchiveHeaders(archive);
  const name = archiveName(entries);
  const tmp = mkdtempSync(join(tmpdir(), "code-scanner-verify-"));
  try {
    must(
      run("tar", ["xzf", resolve(archive), "-C", tmp], { cwd: tmp, env: process.env }),
      0,
      "tar xzf",
    );
    smoke(tmp, name);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

const dispatch = (argv: readonly string[], repo: string): void => {
  if (argv[0] === "verify" && argv[1] !== undefined) {
    verify(argv[1]);
    return;
  }
  if (argv.length === 0) {
    main(repo);
    return;
  }
  throw new Error("usage: release-tarball.ts | release-tarball.ts verify <archive>");
};

/** Dispatches the command line (without node and script); returns the exit code. */
export const cli = (argv: readonly string[], repo: string = REPO): number => {
  try {
    dispatch(argv, repo);
    return 0;
  } catch (error) {
    console.error(`release-tarball: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = cli(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}
