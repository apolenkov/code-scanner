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

import type { Finding, KeyDigest, MaskEdge, ResolvedScanConfig, ScanOutcome } from "@codescan/core";
import { baselineKeysOf, DEFAULT_MASK_EDGE, maskSecret, suppressedFindings } from "@codescan/core";

import type { ScanArgs } from "../args/args.js";
import { BaselineFileError, readBaselineFile, writeBaselineFile } from "../args/baseline-file.js";
import {
  EXIT_CHECK_ERRORS,
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_FINDINGS,
} from "../exit-code/exit-codes.js";
import type { Io } from "../process/io.js";
import { isInsideDir } from "../run-report/report-paths.js";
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
      `${KEY_ENV} is ${key === "" ? "not set" : "too short"}: --baseline and --write-baseline need a secret key of at least ${String(MIN_KEY_LENGTH)} characters (generate one with: openssl rand -hex 32)\n`,
    );
    return undefined;
  }
  return (message) => createHmac("sha256", key).update(message).digest("hex");
};

/** Under `--reveal` the excerpt is the raw value: keys are taken from its
 * masked form at the run's mask width, so they match a normal run of that
 * width and never hash the plaintext. */
const maskedForBaseline = (finding: Finding, reveal: boolean, maskEdge?: MaskEdge): Finding =>
  reveal ? { ...finding, excerpt: maskSecret(finding.excerpt, maskEdge) } : finding;

interface SuppressedCountInput {
  readonly findings: readonly Finding[];
  readonly reveal: boolean;
  readonly accepted: ReadonlyMap<string, number>;
  readonly digest: KeyDigest;
  readonly maskEdge?: MaskEdge | undefined;
}

/** How many findings the accepted keys cover. Decided once per run: every
 * match spends an accepted occurrence, so the report line and the exit code
 * read the same number. */
const suppressedCount = ({
  findings,
  reveal,
  accepted,
  digest,
  maskEdge,
}: SuppressedCountInput): number =>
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
const baselineOptionsOf = (
  digest: KeyDigest,
  accepted: ReadonlyMap<string, number> | undefined,
  writePath: string | undefined,
): BaselineOptions => ({
  digest,
  ...(accepted === undefined ? {} : { accepted }),
  ...(writePath === undefined ? {} : { writePath }),
});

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
  return baselineOptionsOf(digest, accepted, args.writeBaselinePath);
};

interface UnmatchedBaselineInput {
  readonly accepted: ReadonlyMap<string, number>;
  readonly suppressed: number;
  readonly findingCount: number;
  readonly io: Io;
  readonly maskEdge: MaskEdge;
}

/** A run where the baseline holds keys, findings exist and not one key
 * matched usually means another CODESCAN_BASELINE_KEY: the file cannot tell
 * (no key check inside it), so the run says so once. A key is a hash of the
 * masked excerpt, so a non-default mask width is the other usual cause and
 * gets its own line. The exit code is not touched. */
const warnUnmatchedBaseline = ({
  accepted,
  suppressed,
  findingCount,
  io,
  maskEdge,
}: UnmatchedBaselineInput): void => {
  const total = [...accepted.values()].reduce((sum, n) => sum + n, 0);
  if (total === 0 || suppressed > 0 || findingCount === 0) return;
  io.err(
    `warning: 0 of ${String(total)} baseline keys matched; was the baseline built with another ${KEY_ENV}?\n`,
  );
  if (maskEdge !== DEFAULT_MASK_EDGE) {
    io.err(
      `note: this run masks excerpts at --mask-edge ${String(maskEdge)}; baseline keys depend on the width, so a baseline written at another width does not match\n`,
    );
  }
};

interface BaselineSuppressedInput {
  readonly reveal: boolean;
  readonly baseline: BaselineOptions | undefined;
  readonly io: Io;
  readonly maskEdge?: MaskEdge | undefined;
}

/** The count of findings the baseline covers (undefined without `--baseline`),
 * decided once for the report line and the exit code; warns when no key of a
 * non-empty baseline matched. */
export const baselineSuppressed = (
  findings: readonly Finding[],
  { reveal, baseline, io, maskEdge }: BaselineSuppressedInput,
): number | undefined => {
  if (baseline?.accepted === undefined) return undefined;
  const suppressed = suppressedCount({
    findings,
    reveal,
    accepted: baseline.accepted,
    digest: baseline.digest,
    maskEdge,
  });
  warnUnmatchedBaseline({
    accepted: baseline.accepted,
    suppressed,
    findingCount: findings.length,
    io,
    maskEdge: maskEdge ?? DEFAULT_MASK_EDGE,
  });
  return suppressed;
};

const warnBaselinePath = async (path: string, target: string, io: Io): Promise<void> => {
  const abs = resolve(path);
  // The directory, not the file: a write target may not exist yet.
  const dir = await realpath(join(abs, "..")).catch(() => undefined);
  if (dir !== undefined && isInsideDir(target, join(dir, basename(abs)))) {
    io.err(
      `warning: baseline file is inside the scanned tree (${abs}): its author can hide findings; rebuild it only in a trusted pipeline\n`,
    );
  }
};

/** A baseline inside the scanned tree can be edited by whoever edits the
 * code, so it can hide findings: warn, never fail. Best effort: an
 * unresolvable path is reported by the read or write itself. */
export const warnBaselineInsideTree = async (args: ScanArgs, io: Io): Promise<void> => {
  const target = await realpath(resolve(args.target)).catch(() => undefined);
  if (target === undefined) return;
  const paths = [args.baselinePath, args.writeBaselinePath].filter(
    (path): path is string => path !== undefined,
  );
  await paths.reduce<Promise<void>>(
    (chain, path) => chain.then(() => warnBaselinePath(path, target, io)),
    Promise.resolve(),
  );
};

import { assessCommand, requiresFailure } from "../run-report/assessment.js";

interface RecordBaselineInput {
  readonly refusal: string | undefined;
  readonly refusalCode: number;
  readonly path: string | undefined;
  readonly digest: KeyDigest | undefined;
  readonly outcome: Pick<ScanOutcome, "findings" | "status">;
  readonly io: Io;
}

/** The scan and its report are already written: a failed baseline write
 * only turns the exit code into 2 and names the file. */
const recordBaseline = async ({
  path,
  digest,
  outcome,
  io,
  refusal,
  refusalCode,
}: RecordBaselineInput): Promise<number | undefined> => {
  if (path === undefined || digest === undefined) return undefined;
  if (refusal !== undefined) {
    io.err(`warning: baseline not written, ${refusal}\n`);
    return refusalCode;
  }
  try {
    await writeBaselineFile(
      path,
      outcome.findings.flatMap((finding) => baselineKeysOf(finding, digest)),
    );
    return undefined;
  } catch (error) {
    if (!(error instanceof BaselineFileError)) throw error;
    io.err(`${error.message}\n`);
    return EXIT_ERROR;
  }
};

/** Replacing accepted keys is safe only when every selected stream checked
 * every file. A partially covered run, even one with findings, cannot prove
 * that earlier accepted occurrences are gone. */
const baselineRefusal = (
  streams: ResolvedScanConfig["streams"],
  { files, coverage }: Pick<ScanOutcome, "files" | "coverage">,
  assessment: ReturnType<typeof assessCommand>,
): string | undefined => {
  if (files.length === 0) return "no files were checked";
  if (assessment.kind !== "completed" || assessment.waiting === true)
    return assessment.reason ?? assessment.label;
  if (files.some(({ verdict }) => verdict !== "clean" && verdict !== "flagged"))
    return "some files could not be checked";
  if (streams.length === 0 || streams.some((stream) => coverage[stream]?.checked !== files.length))
    return "not every selected stream checked every file";
  return undefined;
};

interface ExitCodeInput {
  readonly assessment?: ReturnType<typeof assessCommand>;
  readonly baseline: Pick<BaselineOptions, "digest" | "writePath"> | undefined;
  readonly suppressed: number;
  readonly io: Io;
}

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
  { baseline, suppressed, io, assessment = assessCommand(config.streams, outcome) }: ExitCodeInput,
): Promise<number> => {
  const findings = outcome.findings.map((finding) =>
    maskedForBaseline(finding, config.reveal, config.maskEdge),
  );
  warnCheckErrors(outcome.files, io);
  const skipped = warnSkippedFiles(outcome, config.failOnSkip, io);
  const baselineCode = await recordBaseline({
    refusal: baselineRefusal(config.streams, outcome, assessment),
    // A signal-stopped scan keeps the normal signal exit in runScanCommand.
    refusalCode: assessment.kind === "stopped" ? EXIT_CHECK_ERRORS : EXIT_ERROR,
    path: baseline?.writePath,
    digest: baseline?.digest,
    outcome: { ...outcome, findings },
    io,
  });
  if (baselineCode !== undefined) return baselineCode;
  const open = findings.length > suppressed;
  if (open && !config.noFail) return EXIT_FINDINGS;
  const fileError = outcome.files.some((file) => file.verdict === "error");
  const unchecked = requiresFailure(assessment, config.allowCheckErrors, fileError);
  return unchecked || skipped ? EXIT_CHECK_ERRORS : EXIT_CLEAN;
};
