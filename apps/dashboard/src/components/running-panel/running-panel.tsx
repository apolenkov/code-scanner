import type { ApiFileRow } from "../../api/types.js";
import { type PanelModelProps, usePanelModel } from "../../hooks/scan-detail/use-running-panel.js";
import { PanelBody } from "./running-panel-body.js";
import { liveEta, ScaleBlock } from "./running-panel-scale.js";

type RunningPanelProps = PanelModelProps;

interface PanelSectionsProps {
  readonly props: RunningPanelProps;
  readonly model: ReturnType<typeof usePanelModel>;
}

/** Optional job-starter passthrough for the gate lanes. */
const jobOf = (onJobStarted: ((jobId: number) => void) | undefined) =>
  onJobStarted === undefined ? {} : { onJobStarted };

const ScaleSection = ({ props, model }: PanelSectionsProps) => (
  <ScaleBlock
    scan={model.scan}
    derived={model.derived}
    summary={model.summary}
    status={model.status}
    stoppedAt={model.feed.terminal?.at ?? model.scan.finishedAt}
    liveText={model.liveText}
    pendingJobId={props.pendingJobId}
    etaMs={liveEta({
      feed: model.feed,
      total: model.derived.total,
      now: model.now,
      hide: model.summary.hasStalledOrFailed,
    })}
  />
);

const BodySection = ({ props, model }: PanelSectionsProps) => {
  const fileRows: readonly ApiFileRow[] | undefined = props.fileRows;
  return (
    <PanelBody
      derived={model.derived}
      summary={model.summary}
      scan={model.scan}
      api={props.api}
      stopping={model.derived.stopping}
      stopError={model.stopError}
      onStop={model.onStop}
      {...jobOf(props.onJobStarted)}
      streamActivity={model.derived.live?.streamActivity}
      now={model.now}
      status={model.status}
      mode={model.feed.mode}
      phases={model.feed.phases}
      sinceAt={model.sinceAt}
      fileRows={fileRows}
    />
  );
};

const PanelSections = ({ props, model }: PanelSectionsProps) => (
  <>
    <ScaleSection props={props} model={model} />
    <BodySection props={props} model={model} />
  </>
);

/** Live scan panel: settled scale, Tools, summary and phase log. */
export const RunningPanel = (props: RunningPanelProps): React.JSX.Element => {
  const model = usePanelModel(props);
  const outcome = model.derived.live?.outcome ?? model.scan.outcome;
  return (
    <section aria-label="live progress" className="border-b border-rule py-3">
      {outcome !== undefined && <p className="sr-only">{outcome.headline}</p>}
      <PanelSections props={props} model={model} />
    </section>
  );
};
