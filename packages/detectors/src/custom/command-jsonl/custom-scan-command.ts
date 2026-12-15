// Command-transport scan body for a custom detector: the child writes
// JSONL verdicts on stdout; each excerpt must verify verbatim in the file
// text before it becomes a finding (unverifiable → diagnostic, never a
// finding on faith).

import type {
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  ScanDiagnostic,
} from "@codescan/core";

import { verifyCommandExcerpt } from "../excerpt-verify/excerpt-verify.js";
import type { CustomSpawnFn } from "./command.adapter.js";
import {
  CUSTOM_COMMAND_KILL_GRACE_MS,
  CUSTOM_DEFAULT_TIMEOUT_MS,
  CUSTOM_MAX_OUTPUT_BYTES,
  runCustomCommand,
} from "./command.adapter.js";
import type { CustomWireFinding } from "./command-jsonl.js";
import { parseCustomJsonl } from "./command-jsonl.js";
import { CUSTOM_DIAG } from "./custom.errors.js";
import type { CustomCommandConfig } from "./custom-config.js";
import { DEFAULT_CONFIDENCE, diag, errorResult, toRaw } from "./custom-result.js";

const verifyWireFinding = (
  finding: CustomWireFinding,
  text: string,
): (CustomWireFinding & { span: RawFindingInput["span"] })[] => {
  const hit = verifyCommandExcerpt(finding.excerpt, finding.line, text);
  return hit === undefined ? [] : [{ ...finding, span: hit.span }];
};

const commandDiagnostics = (
  parsed: {
    readonly findings: readonly unknown[];
    readonly invalidLines: number;
  },
  verifiedCount: number,
): readonly ScanDiagnostic[] => {
  const dropped = parsed.findings.length - verifiedCount;
  return [
    ...(parsed.invalidLines > 0
      ? [
          diag(
            CUSTOM_DIAG.lineInvalid,
            `${String(parsed.invalidLines)} stdout line(s) are not valid verdicts`,
          ),
        ]
      : []),
    ...(dropped > 0
      ? [
          diag(
            CUSTOM_DIAG.excerptDropped,
            `${String(dropped)} verdict finding(s) dropped: excerpt not found verbatim`,
          ),
        ]
      : []),
  ];
};

/** Per-detector run context shared by every file the command scans. */
interface CommandScanContext {
  readonly childEnv: Record<string, string>;
  readonly cwd: string;
  readonly version: string;
  readonly spawnImpl: CustomSpawnFn | undefined;
}

const commandRunOptions = (
  input: DetectorInput,
  config: CustomCommandConfig,
  { childEnv, cwd }: CommandScanContext,
) => ({
  command: config.command,
  args: config.args,
  env: childEnv,
  cwd,
  input: input.item.text,
  timeoutMs: config.timeoutMs ?? CUSTOM_DEFAULT_TIMEOUT_MS,
  killGraceMs: CUSTOM_COMMAND_KILL_GRACE_MS,
  maxOutputBytes: CUSTOM_MAX_OUTPUT_BYTES,
  signal: input.signal,
});

export const scanCommand = async (
  input: DetectorInput,
  config: CustomCommandConfig,
  context: CommandScanContext,
): Promise<DetectorResult> => {
  const { version, spawnImpl } = context;
  try {
    const run = await runCustomCommand(commandRunOptions(input, config, context), spawnImpl);
    const parsed = parseCustomJsonl(run.stdout);
    const verified = parsed.findings.flatMap((finding) =>
      verifyWireFinding(finding, input.item.text),
    );
    const diagnostics = commandDiagnostics(parsed, verified.length);
    return {
      status: "ok",
      findings: verified.map((finding) =>
        toRaw({
          kind: finding.kind,
          excerpt: finding.excerpt,
          confidence: finding.confidence ?? DEFAULT_CONFIDENCE,
          span: finding.span,
          detectorVersion: version,
        }),
      ),
      ...(diagnostics.length === 0 ? {} : { diagnostics }),
    };
  } catch (error) {
    return errorResult(error);
  }
};
