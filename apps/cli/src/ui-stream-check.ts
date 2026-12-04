// Probed stream catalog for `GET /api/streams?check=1` (spec
// dashboard-history "live checks"): static options plus live per-stream
// verdicts and the classifier gate status. Streams are probed in parallel under
// one ceiling; one slow stream never blocks the rest. At most one check
// runs at a time (single flight) and the result is cached for 5 minutes.

import type { GateCheckStatus } from "@codescan/core";

import type { PreflightDeps } from "./preflight.js";
import { defaultStreamOptions } from "./ui-dto.js";
import { createUiPreflightDeps } from "./ui-preflight.js";
import type { AgwPing } from "./ui-stream-live.js";
import { defaultAgwPing, defaultGateStatus } from "./ui-stream-live.js";
import type { Verdict } from "./ui-stream-verdict.js";
import {
  checkedOss,
  checkedStream,
  COULD_NOT_CHECK,
  okVerdict,
  withTimeout,
} from "./ui-stream-verdict.js";

type ProbedOption = ReturnType<typeof defaultStreamOptions>[number];

const CACHE_TTL_MS = 300_000;

const withVerdict = (
  option: ProbedOption,
  verdict: Verdict,
  tools?: Record<string, Verdict>,
): ProbedOption => ({
  ...option,
  preflight: {
    ok: verdict.ok,
    state: verdict.state,
    ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
    checkedAt: verdict.checkedAt,
  },
  ...(tools === undefined ? {} : { toolPreflight: tools }),
});

export interface CheckedCatalog {
  readonly options: readonly ProbedOption[];
  readonly gate: GateCheckStatus;
}

const GATE_DOWN: GateCheckStatus = {
  state: "down",
  reason: "gate did not answer",
};

const checkedOptions = async (
  deps: PreflightDeps,
  env: NodeJS.ProcessEnv,
  ping: AgwPing,
  gateOf: () => Promise<GateCheckStatus>,
  at: number,
): Promise<CheckedCatalog> => {
  const base = defaultStreamOptions();
  const [oss, rest, gate] = await Promise.all([
    checkedOss(deps, at),
    Promise.all(
      base
        .filter((option) => option.id !== "oss")
        .map(async (option) => ({
          option,
          verdict: await checkedStream(option.id, deps, env, ping, at),
        })),
    ),
    withTimeout(gateOf()).then((result) => result ?? GATE_DOWN),
  ]);
  const verdictById = new Map<string, Verdict>([
    ["oss", oss],
    ...rest.map(({ option, verdict }) => [option.id, verdict] as const),
  ]);
  return {
    options: base.map((option) =>
      withVerdict(
        option,
        verdictById.get(option.id) ?? okVerdict(at, COULD_NOT_CHECK),
        option.id === "oss" ? oss.tools : undefined,
      ),
    ),
    gate,
  };
};

export interface StreamChecker {
  readonly check: () => Promise<CheckedCatalog>;
  readonly clear: () => void;
}

export const createStreamChecker = (
  env: NodeJS.ProcessEnv,
  overrides: Partial<Omit<PreflightDeps, "env">> & {
    readonly agwPing?: AgwPing;
    readonly gateStatus?: () => Promise<GateCheckStatus>;
  } = {},
): StreamChecker => {
  const { agwPing, gateStatus, ...preflightOverrides } = overrides;
  const deps = createUiPreflightDeps(env, preflightOverrides);
  const ping = agwPing ?? defaultAgwPing(env);
  const gateOf = gateStatus ?? defaultGateStatus(env);
  const slot: {
    cached: { at: number; data: CheckedCatalog } | undefined;
    inflight: Promise<CheckedCatalog> | undefined;
  } = { cached: undefined, inflight: undefined };
  return {
    check: async () => {
      const hit = slot.cached;
      if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) {
        return hit.data;
      }
      if (slot.inflight !== undefined) return slot.inflight;
      const run = checkedOptions(deps, env, ping, gateOf, Date.now());
      slot.inflight = run;
      try {
        const data = await run;
        slot.cached = { at: Date.now(), data };
        return data;
      } finally {
        slot.inflight = undefined;
      }
    },
    clear: () => {
      slot.cached = undefined;
    },
  };
};
