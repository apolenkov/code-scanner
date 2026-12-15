// Probed stream catalog for `GET /api/streams?check=1` (spec
// dashboard-history-preflight "live checks"): static options plus live per-stream
// verdicts. Streams are probed in parallel under one ceiling; one slow stream
// never blocks the rest. At most one check runs at a time (single flight) and
// the result is cached for 5 minutes.

import type { PreflightDeps } from "../../preflight/preflight.js";
import { createStateCell } from "../../scan-command/state-cell.js";
import { defaultStreamOptions } from "../cache-warning/dto.js";
import { createUiPreflightDeps } from "../lifecycle/preflight.js";
import type { AgwPing } from "./stream-live.js";
import { defaultAgwPing } from "./stream-live.js";
import type { Verdict } from "./stream-verdict.js";
import { checkedOss, checkedStream, COULD_NOT_CHECK, okVerdict } from "./stream-verdict.js";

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
}

interface CheckedOptionsInput {
  readonly deps: PreflightDeps;
  readonly env: NodeJS.ProcessEnv;
  readonly ping: AgwPing;
  readonly at: number;
}

interface ProbedOptionInput {
  readonly option: ReturnType<typeof defaultStreamOptions>[number];
  readonly oss: Awaited<ReturnType<typeof checkedOss>>;
  readonly verdictById: ReadonlyMap<string, Verdict>;
  readonly at: number;
}

const probedOption = ({
  option,
  oss,
  verdictById,
  at,
}: ProbedOptionInput): ReturnType<typeof defaultStreamOptions>[number] =>
  withVerdict(
    option,
    verdictById.get(option.id) ?? okVerdict(at, COULD_NOT_CHECK),
    option.id === "oss" ? oss.tools : undefined,
  );

const checkedOptions = async ({
  deps,
  env,
  ping,
  at,
}: CheckedOptionsInput): Promise<CheckedCatalog> => {
  const base = defaultStreamOptions();
  const [oss, rest] = await Promise.all([
    checkedOss(deps, at),
    Promise.all(
      base
        .filter((option) => option.id !== "oss")
        .map(async (option) => ({
          option,
          verdict: await checkedStream({ stream: option.id, deps, env, ping, at }),
        })),
    ),
  ]);
  const verdictById = new Map<string, Verdict>([
    ["oss", oss],
    ...rest.map(({ option, verdict }) => [option.id, verdict] as const),
  ]);
  return { options: base.map((option) => probedOption({ option, oss, verdictById, at })) };
};

export interface StreamChecker {
  readonly check: () => Promise<CheckedCatalog>;
  readonly clear: () => void;
}

interface CacheState {
  readonly cached: { readonly at: number; readonly data: CheckedCatalog } | undefined;
  readonly inflight: Promise<CheckedCatalog> | undefined;
}

const emptyCache = (): CacheState => ({ cached: undefined, inflight: undefined });

const checkCatalog = async (
  input: CheckedOptionsInput,
  state: ReturnType<typeof createStateCell<CacheState>>,
): Promise<CheckedCatalog> => {
  const current = state.get();
  if (current.cached !== undefined && Date.now() - current.cached.at < CACHE_TTL_MS) {
    return current.cached.data;
  }
  if (current.inflight !== undefined) return current.inflight;
  const run = checkedOptions({ ...input, at: Date.now() });
  state.set({ ...current, inflight: run });
  try {
    const data = await run;
    state.set({ cached: { at: Date.now(), data }, inflight: undefined });
    return data;
  } finally {
    const latest = state.get();
    if (latest.inflight === run) {
      state.set({ ...latest, inflight: undefined });
    }
  }
};

export const createStreamChecker = (
  env: NodeJS.ProcessEnv,
  overrides: Partial<Omit<PreflightDeps, "env">> & {
    readonly agwPing?: AgwPing;
  } = {},
): StreamChecker => {
  const { agwPing, ...preflightOverrides } = overrides;
  const deps = createUiPreflightDeps(env, preflightOverrides);
  const ping = agwPing ?? defaultAgwPing(env);
  const state = createStateCell<CacheState>(emptyCache());
  return {
    check: () => checkCatalog({ deps, env, ping, at: Date.now() }, state),
    clear: () => {
      state.set({ ...state.get(), cached: undefined });
    },
  };
};
