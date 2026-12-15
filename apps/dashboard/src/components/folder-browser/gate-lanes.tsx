/** Stream gate lanes for the scan detail (ADR 0017): one glyph+word row
 * per stream from the server `gates`, with Retry / Skip / Finish
 * skipped. Renders nothing without `gates`, so older servers keep working.
 * Row keys are stream names and focus is never moved, so live updates
 * keep the operator's place. */

import type { GateDto, ProgressDto, ScanStatus } from "../../api/types.js";
import {
  type GateActions,
  type GateApi,
  useGateActions,
} from "../../hooks/poll-delay/use-gate-actions.js";
import {
  finishSkippedLabel,
  hasPendingGateWork,
  orderGateStreams,
} from "../../model/gate-lanes/gate-lanes.js";
import { stalledStreams } from "../../model/scan-request/stall.js";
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

const GateList = ({ names, gates, status, stalled, actions, interrupted }: GateListProps) => (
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
): readonly string[] => (gates === undefined ? [] : orderGateStreams(gates, selected));

const activeNamesOf = (
  gates: Readonly<Record<string, GateDto>>,
  names: readonly string[],
): readonly string[] =>
  names.filter((stream) => {
    const gate = gates[stream];
    return gate !== undefined && hasPendingGateWork(gate);
  });

interface GateSectionProps {
  readonly names: readonly string[];
  readonly gates: Readonly<Record<string, GateDto>>;
  readonly status: ScanStatus;
  readonly stalled: readonly string[];
  readonly actions: GateActions;
  readonly interrupted: boolean;
}

const GateSection = (props: GateSectionProps) => (
  <section aria-label="stream gates" className="mt-2 font-mono text-xs">
    <h2 className="text-[15px] text-ink">Stream gates</h2>
    <GateList
      names={props.names}
      gates={props.gates}
      status={props.status}
      stalled={props.stalled}
      actions={props.actions}
      interrupted={props.interrupted}
    />
    <FinishBlock
      label={finishSkippedLabel(props.gates)}
      finishing={props.actions.finishing}
      error={props.actions.finishError}
      onFinish={props.actions.runFinish}
    />
  </section>
);

export const GateLanes = (props: GateLanesProps): React.JSX.Element | null => {
  const gates = props.gates;
  const actions = useGateActions(props.api, props.scanId, props.onJobStarted);
  const names = namesOf(gates, props.selected);
  if (names.length === 0 || gates === undefined) {
    return null;
  }
  const stalled = stalledStreams({
    streamActivity: props.streamActivity,
    now: props.now,
    status: props.status,
    streams: activeNamesOf(gates, names),
    sinceAt: props.sinceAt,
  });
  const section: GateSectionProps = {
    names,
    gates,
    status: props.status,
    stalled,
    actions,
    interrupted: props.interrupted ?? false,
  };
  return <GateSection {...section} />;
};
