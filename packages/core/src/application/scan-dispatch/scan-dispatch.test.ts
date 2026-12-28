import { describe, expect, it } from "vitest";

import type { PiFindingReview, PiReviewProvenance } from "../../domain/finding/finding.js";
import type { Detector, StoredDetectorResult } from "../ports/detector.port.js";
import { type Collector, createCollector } from "../scan-orchestrator/scan-orchestrator.fixture.js";
import { resumeKey, streamKeyOf } from "../scan-progress/scan-progress.js";
import type { DedupeGroup, GroupCompleted, GroupScan } from "../scan-result/scan-types.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { emitIfFresh } from "./scan-dispatch.js";

const PINNED_PROVENANCE: PiReviewProvenance = {
  providerId: "pi-provider",
  modelId: "pi-model",
  modelRevision: "rev-1",
  routeFingerprint: "route-1",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
};

const GROUP: DedupeGroup = {
  canonical: {
    path: "a.ts",
    absPath: "/repo/a.ts",
    mode: 0o10_0644,
    sha256: "sha-a",
    sizeBytes: 8,
  },
  members: [
    {
      path: "a.ts",
      absPath: "/repo/a.ts",
      mode: 0o10_0644,
      sha256: "sha-a",
      sizeBytes: 8,
    },
  ],
  paths: ["a.ts"],
};

const REVIEW: PiFindingReview = {
  sourceId: "pi-source",
  findingId: "f-0",
  sourceDetector: "pi",
  verdict: "confirm",
  reason: "supported",
  span: { startLine: 1, endLine: 1 },
  provenance: PINNED_PROVENANCE,
};

const piDetector: Detector = {
  id: "pi",
  version: "pi@test",
  piReviewProvenance: PINNED_PROVENANCE,
  scan: () => Promise.resolve({ status: "ok", findings: [] }),
};

const scan = (overrides: Partial<GroupScan> = {}): GroupScan => ({
  group: GROUP,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map(),
  ...overrides,
});

const scopeFor = (
  completed: ReadonlyMap<string, StoredDetectorResult>,
  onGroupCompleted: (event: GroupCompleted) => void,
  signal?: AbortSignal,
): DispatchScope =>
  ({
    config: {},
    stop: { check: () => (signal?.aborted === true ? "stopped-manual" : undefined) },
    runDeps: { signal },
    deps: {
      resume: { completed },
      onGroupCompleted,
    },
    enabled: [piDetector],
    callSink: <T>(callback: (() => T) | undefined): T | undefined =>
      callback === undefined ? undefined : callback(),
  }) as unknown as DispatchScope;

describe("emitIfFresh", () => {
  it("stays silent for a fully resumed group carrying piReviews", () => {
    const completed = new Map<string, StoredDetectorResult>([
      [resumeKey(GROUP, streamKeyOf("oss")), { findings: [] }],
      [resumeKey(GROUP, streamKeyOf("pi")), { findings: [], piReviews: [REVIEW] }],
    ]);
    const events: Collector<GroupCompleted> = createCollector();
    emitIfFresh(
      GROUP,
      scan({
        piReviews: [REVIEW],
        perStream: new Map([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
      scopeFor(completed, events.add),
    );
    expect(events.items()).toEqual([]);
  });
});

describe("emitIfFresh (part 2)", () => {
  it("emits a group whose pi stream checked fresh", () => {
    const completed = new Map<string, StoredDetectorResult>([
      [resumeKey(GROUP, streamKeyOf("oss")), { findings: [] }],
    ]);
    const events: Collector<GroupCompleted> = createCollector();
    emitIfFresh(
      GROUP,
      scan({
        perStream: new Map([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
      scopeFor(completed, events.add),
    );
    expect(events.items()).toHaveLength(1);
    expect(events.items()[0]?.resumeKeys).toEqual([resumeKey(GROUP, streamKeyOf("pi"))]);
  });
});

it("does not reclassify a routine skip after an unrelated late stop", () => {
  const events: Collector<GroupCompleted> = createCollector();
  const skipped = scan({ perStream: new Map([["oss", "skipped"]]) });
  const control = new AbortController();
  const scope = scopeFor(new Map(), events.add, control.signal);
  emitIfFresh(GROUP, skipped, scope);
  control.abort();
  emitIfFresh(GROUP, skipped, scope);
  expect(events.items().map((event) => event.interruptedStreams)).toEqual([undefined, ["pi"]]);
  expect(events.items().map((event) => event.piPending)).toEqual([true, true]);
});

it("lists only the interrupted stream, not the routine skip in the same group", () => {
  const events: Collector<GroupCompleted> = createCollector();
  const mixed = scan({
    perStream: new Map([
      ["oss", "skipped"],
      ["agw", "skipped"],
      ["pi", "checked"],
    ]),
    interruptedStreams: ["oss"],
  });
  emitIfFresh(GROUP, mixed, scopeFor(new Map(), events.add));
  expect(events.items()).toEqual([expect.objectContaining({ interruptedStreams: ["oss"] })]);
});

it("does not count the Pi file cap as interruption after a late stop", () => {
  const events: Collector<GroupCompleted> = createCollector();
  const control = new AbortController();
  const capped = scan({
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
    perStream: new Map([["oss", "skipped"]]),
  });
  control.abort();
  emitIfFresh(GROUP, capped, scopeFor(new Map(), events.add, control.signal));
  expect(events.items()[0]?.interruptedStreams).toBeUndefined();
  expect(events.items()[0]?.stopped).toBe(true);
  expect(events.items()[0]?.piPending).toBeUndefined();
});
