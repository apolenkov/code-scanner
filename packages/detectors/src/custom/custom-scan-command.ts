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
import {
  DEFAULT_CONFIDENCE,
  diag,
  errorResult,
  toRaw,
} from "./custom-result.js";
import { verifyCommandExcerpt } from "./excerpt-verify.js";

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
): ScanDiagnostic[] => {
  const diagnostics: ScanDiagnostic[] = [];
  if (parsed.invalidLines > 0) {
    diagnostics.push(
      diag(
        CUSTOM_DIAG.lineInvalid,
        `${parsed.invalidLines} stdout line(s) are not valid verdicts`,
      ),
    );
  }
  const dropped = parsed.findings.length - verifiedCount;
  if (dropped > 0) {
    diagnostics.push(
      diag(
        CUSTOM_DIAG.excerptDropped,
        `${dropped} verdict finding(s) dropped: excerpt not found verbatim`,
      ),
    );
  }
  return diagnostics;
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
    const run = await runCustomCommand(
      commandRunOptions(input, config, context),
      spawnImpl,
    );
    const parsed = parseCustomJsonl(run.stdout);
    const verified = parsed.findings.flatMap((finding) =>
      verifyWireFinding(finding, input.item.text),
    );
    const diagnostics = commandDiagnostics(parsed, verified.length);
    return {
      status: "ok",
      findings: verified.map((finding) =>
        toRaw(
          finding.kind,
          finding.excerpt,
          finding.confidence ?? DEFAULT_CONFIDENCE,
          finding.span,
          version,
        ),
      ),
      ...(diagnostics.length === 0 ? {} : { diagnostics }),
    };
  } catch (error) {
    return errorResult(error);
  }
};
