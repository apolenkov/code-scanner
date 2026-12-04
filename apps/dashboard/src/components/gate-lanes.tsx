/** Stream gate lanes for the scan detail (ADR 0017): one glyph+word row
 * per stream from the server `gates`, with Retry / Skip / Finish
 * skipped. Renders nothing without `gates`, so older servers keep working.
 * Row keys are stream names and focus is never moved, so live updates
 * keep the operator's place. */

import type { GateDto, ProgressDto, ScanStatus } from "../api/types.js";
import {
  type GateActions,
  type GateApi,
  useGateActions,
} from "../hooks/use-gate-actions.js";
import {
  finishSkippedLabel,
  hasPendingGateWork,
  orderGateStreams,
} from "../model/gate-lanes.js";
import { stalledStreams } from "../model/stall.js";
import { FinishBlock, GateRow } from "./gate-row.js";

interface GateLanesProps {
  readonly scanId: string;
  readonly status: ScanStatus;
  readonly gates?: Readonly<Record<string, GateDto>>;
  readonly selected: readonly string[];
  readonly streamActivity?: ProgressDto["streamActivity"];
  readonly now: number;
  readonly sinceAt: number;
  readonly api: GateApi;
  readonly onJobStarted?: (jobId: number) => void;
  readonly interrupted?: boolean;
}

interface GateListProps {
  readonly names: readonly string[];
  readonly gates: Readonly<Record<string, GateDto>>;
  readonly status: ScanStatus;
  readonly stalled: readonly string[];
  readonly actions: GateActions;
  readonly interrupted: boolean;
}

const GateList = ({
  names,
  gates,
  status,
  stalled,
  actions,
  interrupted,
}: GateListProps) => (
  <ul aria-label="gate states" className="mt-1 space-y-2">
    {names.map((stream) => {
      const gate = gates[stream];
      if (gate === undefined) {
        return null;
      }
      return (
        <GateRow
          key={stream}
          stream={stream}
          gate={gate}
          status={status}
          stalled={stalled.includes(stream)}
          actions={actions}
          interrupted={interrupted}
        />
      );
    })}
  </ul>
);

const namesOf = (
  gates: Readonly<Record<string, GateDto>> | undefined,
  selected: readonly string[],
): readonly string[] =>
  gates === undefined ? [] : orderGateStreams(gates, selected);

const activeNamesOf = (
  gates: Readonly<Record<string, GateDto>>,
  names: readonly string[],
): readonly string[] =>
  names.filter((stream) => {
    const gate = gates[stream];
    return gate !== undefined && hasPendingGateWork(gate);
  });

export const GateLanes = ({
  scanId,
  status,
  gates,
  selected,
  streamActivity,
  now,
  sinceAt,
  api,
  onJobStarted,
  interrupted = false,
}: GateLanesProps) => {
  const actions = useGateActions(api, scanId, onJobStarted);
  const names = namesOf(gates, selected);
  if (names.length === 0 || gates === undefined) {
    return null;
  }
  const active = activeNamesOf(gates, names);
  const stalled = stalledStreams(streamActivity, now, status, active, sinceAt);
  return (
    <section aria-label="stream gates" className="mt-2 font-mono text-xs">
      <h2 className="text-[15px] text-ink">Stream gates</h2>
      <GateList
        names={names}
        gates={gates}
        status={status}
        stalled={stalled}
        actions={actions}
        interrupted={interrupted}
      />
      <FinishBlock
        label={finishSkippedLabel(gates)}
        finishing={actions.finishing}
        error={actions.finishError}
        onFinish={actions.runFinish}
      />
    </section>
  );
};
