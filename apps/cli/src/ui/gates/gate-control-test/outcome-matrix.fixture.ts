import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sha256Hex } from "@codescan/core";
import { type GroupStreamStatus, type HistoryStore, openHistory } from "@codescan/history";

import { exitCodeFor } from "../../../baseline/scan-baseline.js";
import { config, ioOf, outcome } from "../../../exit-code/exit-code-test/scan-outcome.fixture.js";
import { commandStatus } from "../../../run-report/assessment.js";
import { createStateCell } from "../../../state/state-cell.js";
import { completedGroup, scanInput } from "../../../test-utils/ui/ui-fixtures.js";
import { createUiHttpClient } from "../../../test-utils/ui/ui-http.fixture.js";
import { requestSnapshot } from "../../../test-utils/ui/ui-read.fixture.js";
import { fakeManager } from "../../../test-utils/ui/ui-server.fixture.js";
import { assertStreamRequest, requireStoredScan } from "../../add-stream/add-stream-validate.js";
import type {
  AddStreamRequest,
  ApiFileRow,
  ApiScanDetail,
  ApiScanSummary,
} from "../../contract/dto.js";
import { readPortablePayload } from "../../export/export-payload.js";
import { uiReadStoreFrom } from "../../read/read.js";
import { createUiServer } from "../../server/server.js";
import { withGates } from "../../sse/progress-gates.js";
import { pollingContext } from "../../sse/sse-throttle-test/sse-progress-harness.fixture.js";
import { createFinishSkipped, requireScan } from "../gate-ops.js";
import { retryPlan } from "../retry-plan.js";
import { type Sequence, writeSequence } from "./write-sequence.fixture.js";

const eventOutcome = (store: HistoryStore, detail: ApiScanDetail) => {
  const ctx = pollingContext({ value: detail.status });
  const data = {
    done: 1,
    at: 0,
    phase: { name: "scan" as const },
    total: 1,
    perStream: detail.coverage,
  };
  return withGates({
    ctx: { ...ctx, store: uiReadStoreFrom(store) },
    scanId: detail.id,
    data,
    reuse: false,
  }).outcome;
};

const stopped = "stopped-manual";
const deadline = "stopped-deadline";
const states = [
  "absent",
  "skipped",
  "failed",
  stopped,
  deadline,
  "expired",
  "live",
  "added",
  "running",
  "completed",
  "error",
] as const;
type State = (typeof states)[number];
const finished = (value: State) => value === "completed" || value === "added";
const live = (value: State) => value === "running" || value === "live";
const streamCases = states.flatMap((left) => states.map((right) => ({ left, right })));
const terminal = ["completed", "failed", stopped, deadline] as const;
export const matrix = [
  ...[false, true].flatMap((parts) =>
    streamCases.map((pair) => ({ ...pair, parts, scan: undefined })),
  ),
  ...terminal.map((scan) => ({
    left: "completed" as const,
    right: "completed" as const,
    parts: false,
    scan,
  })),
];
type Scenario = (typeof matrix)[number];

const mark = (value: State): GroupStreamStatus => {
  if (value === "error") return "error";
  return finished(value) ? "checked" : "skipped";
};

const savedSummary = {
  usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
  timings: { totalWallMs: 1, piCallMs: 0 },
};
const timeToLive = 45_000;
const missing = (value: State) => value === "skipped" || value === "absent";
const selection = ({ left, right }: Pick<Scenario, "left" | "right">) => {
  if (missing(right) && !missing(left)) return ["fio"];
  if (missing(left) && !missing(right)) return ["gitleaks"];
  return ["gitleaks", "fio"];
};
const ossMark = ({ left, right, parts }: Omit<Scenario, "scan">): GroupStreamStatus => {
  if (parts && [left, right].includes("error")) return "error";
  return parts && finished(right) ? "checked" : mark(left);
};
const finishedAt = 2000;
const streamVerdicts = ({ left, right, parts }: Scenario) => {
  const oss = ossMark({ left, right, parts });
  const perStream: [string, GroupStreamStatus][] = [];
  if (parts || left !== "absent") perStream.push(["oss", oss]);
  if (!parts && right !== "absent") perStream.push(["agw", mark(right)]);
  return perStream;
};
const writeResults = (store: HistoryStore, id: string, scenario: Scenario) => {
  const { parts, left, right } = scenario;
  const perStream = streamVerdicts(scenario);
  const streams = parts ? ["oss"] : ["oss", "agw"];
  store.recordGroup(id, completedGroup({ paths: ["a.ts"], perStream }));
  const skipped = streams.filter((_, index) =>
    parts ? missing(left) || missing(right) : [left, right][index] === "skipped",
  );
  store.setStreamSkipped(id, skipped);
};
const setup = (store: HistoryStore, id: string, scenario: Scenario) => {
  const { left, right, parts, scan } = scenario;
  const streams = parts ? ["oss"] : ["oss", "agw"];
  const request = requestSnapshot({
    streams,
    ossTools: parts ? selection({ left, right }) : ["fio"],
  });
  const original = streams.filter((_, i) => [left, right][i] !== "added");
  store.openScan(
    scanInput({
      id,
      total: 1,
      targetDir: `/repo/${id}`,
      streams: original,
      request: { ...request, streams: original },
    }),
  );
  writeResults(store, id, scenario);
  store.finishScan(id, scan ?? "completed", savedSummary, finishedAt);
};

const finishOptions = (
  key: string,
  value: "added" | "completed" | "failed" | "stopped-manual" | "stopped-deadline",
) => {
  if (value !== "added") return { status: value };
  return { status: "completed" as const, markStream: key.startsWith("oss:") ? "oss" : key };
};
const run = (store: HistoryStore, id: string, [key, value]: readonly [string, State]) => {
  if (value === "absent" || value === "skipped" || value === "error") return;
  const runId = store.openStreamRun(id, key, "tool@1", "cfg");
  if (value === "running" || value === "live" || value === "expired") return;
  store.finishScanRun(runId, finishOptions(key, value));
};

const record = (store: HistoryStore, id: string, scenario: Scenario) => {
  const { left, right, parts } = scenario;
  setup(store, id, scenario);
  if (scenario.scan !== undefined) return undefined;
  const pairs: readonly [string, State][] = [
    [parts ? "oss:gitleaks" : "oss", left],
    [parts ? "oss:fio" : "agw", right],
  ];
  pairs
    .toSorted((a, b) => Number(live(a[1])) - Number(live(b[1])))
    .forEach(([key, value]) => {
      run(store, id, [key, value]);
    });
  return live(left) || live(right) ? store.acquireRun(id, "worker", timeToLive) : undefined;
};

const expiredLease = (db: string, id: string, { left, right }: Scenario) => {
  if (left !== "expired" && right !== "expired") return undefined;
  const writer = openHistory(db, { now: () => Date.now() - timeToLive - 1 });
  try {
    return writer.acquireRun(id, "abandoned", timeToLive);
  } finally {
    writer.close();
  }
};
type Trace = "changed" | "resume" | "add-stop" | "routine-skip" | "unknown";
const traceGroup = (action: Trace) => {
  const perStream: [string, GroupStreamStatus][] = [
    ["oss", action === "routine-skip" ? "skipped" : "checked"],
  ];
  if (action === "resume") perStream.push(["agw", "checked"]);
  const group = completedGroup({ paths: ["a.ts"], perStream });
  return action === "unknown" ? { ...group, resumeKeys: [] } : group;
};
const trace = (store: HistoryStore, id: string, action: Trace): void => {
  const resume = action === "resume";
  const streams = resume ? ["agw"] : ["oss"];
  const request = requestSnapshot({ streams });
  store.openScan(scanInput({ id, total: 1, targetDir: `/repo/${id}`, streams, request }));
  store.recordGroup(id, traceGroup(action));
  store.finishScan(id, resume ? stopped : "completed", savedSummary, finishedAt);
  if (action === "changed") {
    const runId = store.openStreamRun(id, "agw", "agw@1", "cfg");
    store.recordGroup(id, completedGroup({ paths: ["a.ts"], sha256: sha256Hex("new") }), { runId });
    store.finishScanRun(runId, { status: "completed", markStream: "agw" });
  }
  if (action === "add-stop") run(store, id, ["pi", stopped]);
  if (resume) {
    run(store, id, ["oss:gitleaks", stopped]);
    run(store, id, ["oss:fio", "added"]);
    store.resumeScan(id);
    store.finishScan(id, "completed", savedSummary, finishedAt);
  }
};

const prepareRow =
  (store: HistoryStore, db: string) =>
  (scenario: Scenario | Trace | PartialRun | Sequence, id: string) => {
    if (typeof scenario !== "string" && "steps" in scenario) {
      writeSequence({ store, db, id }, scenario);
      return;
    }
    if (typeof scenario !== "string" && "partial" in scenario) {
      partialRun({ store, id, db }, scenario);
      return undefined;
    }
    if (typeof scenario !== "string")
      return record(store, id, scenario) ?? expiredLease(db, id, scenario);
    trace(store, id, scenario);
    return undefined;
  };

// Exercise the route, selection and validation. The separate gate-control
// suite runs actual jobs in temporary repositories.
const actionManager = (store: HistoryStore) => {
  const retryOne = (scanId: string, request: AddStreamRequest) => {
    const runs = store.scanRuns(scanId);
    const plan = retryPlan(requireScan(store, scanId), runs, request);
    const scan = requireStoredScan(store, scanId, plan.mode);
    assertStreamRequest({ store, scanId, scan, runs, ...plan });
    return Promise.resolve({ jobId: 1, done: Promise.resolve() });
  };
  return fakeManager({
    retryStream: retryOne,
    finishSkipped: createFinishSkipped({
      store,
      lifecycle: createStateCell(true),
      jobs: new Map(),
      retry: { retryOne },
    }),
  });
};
const client = createUiHttpClient("synthetic-fixture");
const readAt =
  (port: number) =>
  async (path: string): Promise<unknown> =>
    (await client.get(port, `/api/scans${path}`)).json();
const matrixCode = (portable: ReturnType<typeof readPortablePayload>) =>
  exitCodeFor(config(), outcome([], portable.files, portable.summary.coverage), {
    assessment: portable.summary.outcome,
    baseline: undefined,
    suppressed: 0,
    io: ioOf(),
  });
const checkWith = (store: HistoryStore, db: string, port: number) => {
  const read = readAt(port);
  return async (scenario: Scenario | Trace | PartialRun | Sequence, index: number) => {
    const id = `row-${String(index)}-`;
    const lease = prepareRow(store, db)(scenario, id);
    const detail = (await read(`/${id}`)) as ApiScanDetail;
    const list = (await read(`?repo=${id}`)) as { scans: ApiScanSummary[] };
    const catalogue = (await read(`/${id}/files`)) as { items: ApiFileRow[] };
    const event = eventOutcome(store, detail);
    const portable = readPortablePayload(db, id);
    if (lease !== undefined) store.releaseRun(lease);
    return {
      retry: (stream: string) => client.post(port, `/api/scans/${id}/streams/${stream}/retry`, {}),
      finish: () => client.post(port, `/api/scans/${id}/finish-skipped`, {}),
      filtered: async (verdict: string) =>
        (await read(`/${id}/files?verdict=${verdict}`)) as { total: number; items: ApiFileRow[] },
      rows: catalogue.items,
      stored: store.consolidatedFiles(id),
      keys: [...store.completedKeys(id)],
      file: catalogue.items[0],
      event,
      detail,
      list,
      card: list.scans[0],
      portable,
      code: await matrixCode(portable),
      consoleStatus: commandStatus(portable.summary.outcome),
    };
  };
};
interface MatrixServer {
  readonly check: ReturnType<typeof checkWith>;
  readonly close: () => Promise<void>;
}
export const matrixServer = async (): Promise<MatrixServer> => {
  const root = mkdtempSync(join(tmpdir(), "outcome-"));
  const db = join(root, "history.db");
  const store = openHistory(db);
  const server = await createUiServer({
    store: uiReadStoreFrom(store),
    runManager: actionManager(store),
    staticDir: root,
    port: 0,
    token: "synthetic-fixture",
  });
  return {
    check: checkWith(store, db, server.port),
    close: async () => {
      await server.close();
      store.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
};

const scanStates = [...terminal, "interrupted"] as const;
const tails = ["error", "skipped", "addition"] as const;
export const partialMatrix = scanStates.flatMap((scan) =>
  tails.flatMap((tail) =>
    [false, true].flatMap((partial) =>
      ([stopped, "failed", deadline, "expired"] as const).map((runStatus) => ({
        scan,
        tail,
        partial,
        runStatus,
      })),
    ),
  ),
);
type PartialRun = (typeof partialMatrix)[number];
const staleRow = (db: string, id: string) => {
  // Model a stale running row with exportable timing metadata.
  const connection = new DatabaseSync(db);
  try {
    connection
      .prepare("UPDATE scans SET status = 'running', finished_at = NULL WHERE id = ?")
      .run(id);
  } finally {
    connection.close();
  }
};

const checkedDigit = (partial: boolean, digit: string) => partial && digit !== "4";
const partialGroup = (digit: string, { tail, partial }: PartialRun) => {
  const status = checkedDigit(partial, digit) ? "checked" : tail;
  const perStream: [string, GroupStreamStatus][] = [
    ["oss", status === "addition" ? "checked" : status],
  ];
  if (tail === "addition") perStream.push(["pi", status === "checked" ? "checked" : "skipped"]);

  return completedGroup({ paths: [`${digit}.ts`], sha256: sha256Hex(digit), perStream });
};
const partialRun = (
  { store, id, db }: { readonly store: HistoryStore; readonly id: string; readonly db: string },
  scenario: PartialRun,
) => {
  const { scan } = scenario;
  const streams = ["oss"];
  const request = requestSnapshot({ streams, ossTools: ["fio", "gitleaks"] });
  const scanRun = store.openScan(
    scanInput({ id, total: 4, targetDir: `/repo/${id}`, streams, request }),
  );
  for (const digit of ["1", "2", "3", "4"]) {
    store.recordGroup(id, partialGroup(digit, scenario), { runId: scanRun });
  }
  store.finishScan(id, scan === "interrupted" ? stopped : scan, savedSummary, finishedAt);
  if (scan === "interrupted") staleRow(db, id);
  interruptedRun(store, id, scenario);
};
const interruptedRun = (store: HistoryStore, id: string, scenario: PartialRun) => {
  const key = scenario.tail === "addition" ? "pi" : "oss";
  const runId = store.openStreamRun(id, key, "tool@1", "cfg");
  if (scenario.runStatus === "stopped-manual" || scenario.runStatus === deadline) {
    const interrupted = {
      ...completedGroup({ paths: ["4.ts"], sha256: sha256Hex("4"), perStream: [[key, "skipped"]] }),
      interruptedStreams: [key],
    };
    store.recordGroup(id, interrupted, { runId });
  }
  if (scenario.runStatus !== "expired") store.finishScanRun(runId, { status: scenario.runStatus });
};
