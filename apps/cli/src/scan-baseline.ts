// Scan baseline wiring (spec cli-contract-baseline, scan baseline): reads the
// `--baseline` keys before the scan, writes `--write-baseline` after it and
// maps the findings that remain unsuppressed, plus the files that could not
// be checked, to the exit code. The file format lives in baseline-file.ts,
// the key derivation in @codescan/core.
// The secret (CODESCAN_BASELINE_KEY) is read once from the env snapshot,
// validated before any scan cost and kept only inside the digest closure:
// it is never part of the scan config, the request fingerprint, a report or
// a message.

import { createHmac } from "node:crypto";
import { realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import type {
  Finding,
  KeyDigest,
  MaskEdge,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import {
  baselineKeysOf,
  DEFAULT_MASK_EDGE,
  maskSecret,
  suppressedFindings,
} from "@codescan/core";

import type { ScanArgs } from "./args.js";
import {
  BaselineFileError,
  readBaselineFile,
  writeBaselineFile,
} from "./baseline-file.js";
import {
  EXIT_CHECK_ERRORS,
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_FINDINGS,
} from "./exit-codes.js";
import type { Io } from "./io.js";
import { isInsideDir } from "./report-paths.js";
import { warnCheckErrors, warnSkippedFiles } from "./scan-check-errors.js";

const KEY_ENV = "CODESCAN_BASELINE_KEY";
const MIN_KEY_LENGTH = 16;

export interface BaselineOptions {
  /** HMAC-SHA256 under the validated secret; hex. */
  readonly digest: KeyDigest;
  /** Keys read from `--baseline` (key to count); findings they cover do not
   * set exit 1. */
  readonly accepted?: ReadonlyMap<string, number>;
  /** `--write-baseline` destination for the keys of this run. */
  readonly writePath?: string;
}

/** The HMAC digest under CODESCAN_BASELINE_KEY, or undefined after a missing
 * or weak key was reported. No fallback to an unkeyed hash; surrounding
 * whitespace (a trailing newline from a secret store) is not part of the key. */
const digestFromEnv = (io: Io): KeyDigest | undefined => {
  const key = io.env[KEY_ENV]?.trim() ?? "";
  if (key.length < MIN_KEY_LENGTH) {
    io.err(
      `${KEY_ENV} is ${key === "" ? "not set" : "too short"}: --baseline and --write-baseline need a secret key of at least ${MIN_KEY_LENGTH} characters (generate one with: openssl rand -hex 32)\n`,
    );
    return undefined;
  }
  return (message) => createHmac("sha256", key).update(message).digest("hex");
};

/** Under `--reveal` the excerpt is the raw value: keys are taken from its
 * masked form at the run's mask width, so they match a normal run of that
 * width and never hash the plaintext. */
const maskedForBaseline = (
  finding: Finding,
  reveal: boolean,
  maskEdge?: MaskEdge,
): Finding =>
  reveal
    ? { ...finding, excerpt: maskSecret(finding.excerpt, maskEdge) }
    : finding;

/** How many findings the accepted keys cover. Decided once per run: every
 * match spends an accepted occurrence, so the report line and the exit code
 * read the same number. */
const suppressedCount = (
  findings: readonly Finding[],
  reveal: boolean,
  accepted: ReadonlyMap<string, number>,
  digest: KeyDigest,
  maskEdge?: MaskEdge,
): number =>
  suppressedFindings(
    findings.map((finding) => maskedForBaseline(finding, reveal, maskEdge)),
    accepted,
    digest,
  ).size;

/** `--baseline` keys, undefined without the flag, or EXIT_ERROR after the
 * failure was reported (the message never carries file content). */
const readAccepted = async (
  args: ScanArgs,
  io: Io,
): Promise<ReadonlyMap<string, number> | undefined | typeof EXIT_ERROR> => {
  if (args.baselinePath === undefined) {
    return undefined;
  }
  try {
    return await readBaselineFile(args.baselinePath);
  } catch (error) {
    if (!(error instanceof BaselineFileError)) throw error;
    io.err(`${error.message}\n`);
    return EXIT_ERROR;
  }
};

/** Everything `--baseline` / `--write-baseline` need before the scan: the key
 * first, then the file, so an unusable baseline fails before any scanning
 * cost. Undefined without either flag (the env is not even looked at), or
 * EXIT_ERROR after the failure was reported. */
export const prepareBaseline = async (
  args: ScanArgs,
  io: Io,
): Promise<BaselineOptions | undefined | typeof EXIT_ERROR> => {
  if (args.baselinePath === undefined && args.writeBaselinePath === undefined) {
    return undefined;
  }
  const digest = digestFromEnv(io);
  if (digest === undefined) return EXIT_ERROR;
  const accepted = await readAccepted(args, io);
  if (accepted === EXIT_ERROR) return EXIT_ERROR;
  return {
    digest,
    ...(accepted === undefined ? {} : { accepted }),
    ...(args.writeBaselinePath === undefined
      ? {}
      : { writePath: args.writeBaselinePath }),
  };
};

/** A run where the baseline holds keys, findings exist and not one key
 * matched usually means another CODESCAN_BASELINE_KEY: the file cannot tell
 * (no key check inside it), so the run says so once. A key is a hash of the
 * masked excerpt, so a non-default mask width is the other usual cause and
 * gets its own line. The exit code is not touched. */
const warnUnmatchedBaseline = (
  accepted: ReadonlyMap<string, number>,
  suppressed: number,
  findingCount: number,
  io: Io,
  maskEdge: MaskEdge = DEFAULT_MASK_EDGE,
): void => {
  const total = [...accepted.values()].reduce((sum, n) => sum + n, 0);
  if (total === 0 || suppressed > 0 || findingCount === 0) return;
  io.err(
    `warning: 0 of ${total} baseline keys matched; was the baseline built with another ${KEY_ENV}?\n`,
  );
  if (maskEdge !== DEFAULT_MASK_EDGE) {
    io.err(
      `note: this run masks excerpts at --mask-edge ${maskEdge}; baseline keys depend on the width, so a baseline written at another width does not match\n`,
    );
  }
};

/** The count of findings the baseline covers (undefined without `--baseline`),
 * decided once for the report line and the exit code; warns when no key of a
 * non-empty baseline matched. */
export const baselineSuppressed = (
  findings: readonly Finding[],
  reveal: boolean,
  baseline: BaselineOptions | undefined,
  io: Io,
  maskEdge?: MaskEdge,
): number | undefined => {
  if (baseline?.accepted === undefined) return undefined;
  const suppressed = suppressedCount(
    findings,
    reveal,
    baseline.accepted,
    baseline.digest,
    maskEdge,
  );
  warnUnmatchedBaseline(
    baseline.accepted,
    suppressed,
    findings.length,
    io,
    maskEdge,
  );
  return suppressed;
};

/** A baseline inside the scanned tree can be edited by whoever edits the
 * code, so it can hide findings: warn, never fail. Best effort: an
 * unresolvable path is reported by the read or write itself. */
export const warnBaselineInsideTree = async (
  args: ScanArgs,
  io: Io,
): Promise<void> => {
  const target = await realpath(resolve(args.target)).catch(() => undefined);
  for (const path of [args.baselinePath, args.writeBaselinePath]) {
    if (path === undefined || target === undefined) continue;
    const abs = resolve(path);
    // The directory, not the file: a write target may not exist yet.
    const dir = await realpath(join(abs, "..")).catch(() => undefined);
    if (dir !== undefined && isInsideDir(target, join(dir, basename(abs)))) {
      io.err(
        `warning: baseline file is inside the scanned tree (${abs}): its author can hide findings; rebuild it only in a trusted pipeline\n`,
      );
    }
  }
};

/** The scan and its report are already written: a failed baseline write
 * only turns the exit code into 2 and names the file. A run that did not
 * complete holds a partial set of keys, so it leaves the file untouched. */
const recordBaseline = async (
  path: string | undefined,
  digest: KeyDigest | undefined,
  outcome: Pick<ScanOutcome, "findings" | "status">,
  io: Io,
): Promise<boolean> => {
  if (path === undefined || digest === undefined) return true;
  if (outcome.status !== "completed") {
    io.err("warning: baseline not written, the scan did not complete\n");
    return true;
  }
  try {
    await writeBaselineFile(
      path,
      outcome.findings.flatMap((finding) => baselineKeysOf(finding, digest)),
    );
    return true;
  } catch (error) {
    if (!(error instanceof BaselineFileError)) throw error;
    io.err(`${error.message}\n`);
    return false;
  }
};

/** Writes the baseline when asked, then picks the exit code from the
 * findings the baseline does not cover, the files that could not be
 * checked and, under --fail-on-skip, the files any stream skipped
 * (`--no-fail` only hides findings, `--allow-check-errors` only hides
 * check errors). A run stopped before the end never exits clean.
 * `suppressed` is the count decided once by
 * {@link suppressedCount}. */
export const exitCodeFor = async (
  config: ResolvedScanConfig,
  outcome: Pick<ScanOutcome, "findings" | "status" | "files" | "coverage">,
  baseline: Pick<BaselineOptions, "digest" | "writePath"> | undefined,
  suppressed: number,
  io: Io,
): Promise<number> => {
  const findings = outcome.findings.map((finding) =>
    maskedForBaseline(finding, config.reveal, config.maskEdge),
  );
  warnCheckErrors(outcome.files, io);
  const skipped = warnSkippedFiles(outcome.coverage, config.failOnSkip, io);
  if (
    !(await recordBaseline(
      baseline?.writePath,
      baseline?.digest,
      { ...outcome, findings },
      io,
    ))
  ) {
    return EXIT_ERROR;
  }
  const open = findings.length > suppressed;
  if (open && !config.noFail) return EXIT_FINDINGS;
  const unchecked =
    outcome.status !== "completed" ||
    (!config.allowCheckErrors &&
      outcome.files.some((file) => file.verdict === "error"));
  return unchecked || skipped ? EXIT_CHECK_ERRORS : EXIT_CLEAN;
};
