/** Show-in-context section of a finding card: Found value plus the
 * confirmation gate for live secrets, one stateful button, and the code
 * window itself. Lines stay in hook memory plus a file-view session map;
 * collapsing the card resets them out of the DOM. Auto-loads low/medium. */

import type { ViewerFinding } from "@codescan/viewer";
import { useEffect, useReducer, useState } from "react";

import type { DashboardApi } from "../../../api/api-context/dashboard-api.js";
import {
  type ContextSession,
  useFindingContext,
} from "../../../hooks/poll-delay/use-finding-context.js";
import { extractFoundValue } from "../../../model/catalog-model/context-window.js";
import { FoundLine } from "../found-line/found-line.js";
import { ContextSwitch } from "./context-switch.js";

export interface FindingContextDeps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly available: boolean;
  readonly headSha: string;
  readonly session?: ContextSession;
}

const needsConfirm = (finding: ViewerFinding): boolean =>
  finding.severity === "high" || finding.kind === "credential-secret";

/** Collapse, file or scan change drops the window out of the DOM. */
const useResetOnClose = (open: boolean, reset: () => void): void => {
  useEffect(() => {
    if (open) {
      return;
    }
    reset();
  }, [open, reset]);
};

/** Auto-load once per card expansion for low/medium only; high and
 * secrets stay manual. A manual Hide disarms the expansion, so the idle
 * status left behind must not reload until Show or collapse + re-expand. */
interface AutoLoadArgs {
  readonly open: boolean;
  readonly available: boolean;
  readonly finding: ViewerFinding;
  readonly status: string;
  readonly load: () => void;
}

const useAutoLoad = ({ open, available, finding, status, load }: AutoLoadArgs): void => {
  const [armed, setArmed] = useReducer((_: boolean, next: boolean) => next, true);
  useEffect(() => {
    if (!open) {
      setArmed(true);
    }
  }, [open]);
  const severity = finding.severity;
  const kind = finding.kind;
  useEffect(() => {
    if (
      open &&
      armed &&
      available &&
      status === "idle" &&
      (severity === "low" || severity === "medium") &&
      kind !== "credential-secret"
    ) {
      setArmed(false);
      load();
    }
  }, [open, armed, available, severity, kind, status, load]);
};

const ContextOff = () => (
  <p className="mt-1 text-xs text-ink-2">
    Context is off: the dashboard runs with --no-auth. Restart without it.
  </p>
);

/** Confirmation state for live-secret lines. */
const useGate = (
  load: () => void,
): {
  readonly confirmed: boolean;
  readonly gateOpen: boolean;
  readonly confirm: () => void;
  readonly openGate: () => void;
  readonly cancelGate: () => void;
} => {
  const [confirmed, setConfirmed] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  return {
    confirmed,
    gateOpen,
    confirm: () => {
      setConfirmed(true);
      setGateOpen(false);
      load();
    },
    openGate: () => {
      setGateOpen(true);
    },
    cancelGate: () => {
      setGateOpen(false);
    },
  };
};

type Gate = ReturnType<typeof useGate>;

type Ctx = ReturnType<typeof useFindingContext>;

const useFound = (
  finding: ViewerFinding,
  ctx: Ctx,
): { readonly value: string | null; readonly loaded: boolean } => ({
  value: ctx.data === undefined ? null : extractFoundValue(finding.excerpt, ctx.data, finding.span),
  loaded: ctx.status === "loaded",
});

const useToggle = (finding: ViewerFinding, ctx: Ctx, gate: Gate): (() => void) => {
  const confirmed = gate.confirmed;
  return () => {
    if (ctx.status !== "idle") {
      ctx.reset();
    } else if (needsConfirm(finding) && !confirmed) {
      gate.openGate();
    } else {
      ctx.load();
    }
  };
};

interface ContextMainProps {
  readonly finding: ViewerFinding;
  readonly path: string;
  readonly headSha: string;
  readonly line: number;
  readonly ctx: Ctx;
  readonly gate: Gate;
  readonly value: string | null;
  readonly loaded: boolean;
}

const ContextMain = (props: ContextMainProps) => {
  const { finding, path, headSha, line, ctx, gate, value, loaded } = props;
  const onToggle = useToggle(finding, ctx, gate);
  return (
    <>
      <FoundLine finding={finding} value={value} loaded={loaded} />
      <ContextSwitch
        finding={finding}
        path={path}
        headSha={headSha}
        line={line}
        status={ctx.status}
        lineCount={ctx.data?.lines.length ?? 0}
        data={ctx.data}
        error={ctx.error}
        confirmed={gate.confirmed}
        gateOpen={gate.gateOpen}
        onConfirm={gate.confirm}
        onCancelGate={gate.cancelGate}
        onToggle={onToggle}
        onRetry={ctx.load}
      />
    </>
  );
};

interface ContextPartProps {
  readonly deps: FindingContextDeps;
  readonly finding: ViewerFinding;
  readonly path: string;
  readonly line: number;
  readonly open: boolean;
}

const contextRequestOf = (deps: FindingContextDeps, path: string, line: number) => ({
  api: deps.api,
  scanId: deps.scanId,
  path,
  line,
  ...(deps.session === undefined ? {} : { session: deps.session }),
});

export const ContextPart = (props: ContextPartProps): React.JSX.Element => {
  const { deps, finding, path, line, open } = props;
  const ctx = useFindingContext(contextRequestOf(deps, path, line));
  const gate = useGate(ctx.load);
  useResetOnClose(open, ctx.reset);
  useAutoLoad({ open, available: deps.available, finding, status: ctx.status, load: ctx.load });
  const { value, loaded } = useFound(finding, ctx);
  if (!deps.available) {
    return (
      <>
        <FoundLine finding={finding} value={null} loaded={false} />
        <ContextOff />
      </>
    );
  }
  const mainProps: ContextMainProps = {
    finding,
    path,
    headSha: deps.headSha,
    line,
    ctx,
    gate,
    value,
    loaded,
  };
  return <ContextMain {...mainProps} />;
};
