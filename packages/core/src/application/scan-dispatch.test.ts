import { describe, expect, it } from "vitest";

import type { PiFindingReview, PiReviewProvenance } from "../domain/finding.js";
import type { Detector, StoredDetectorResult } from "./detector.port.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { emitIfFresh } from "./scan-dispatch.js";
import { resumeKey, streamKeyOf } from "./scan-progress.js";
import type { DedupeGroup, GroupCompleted, GroupScan } from "./scan-types.js";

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
  events: GroupCompleted[],
): DispatchScope =>
  ({
    config: {},
    deps: {
      resume: { completed },
      onGroupCompleted: (event: GroupCompleted) => events.push(event),
    },
    enabled: [piDetector],
    callSink: <T>(callback: (() => T) | undefined): T | undefined =>
      callback === undefined ? undefined : callback(),
  }) as unknown as DispatchScope;

describe("emitIfFresh", () => {
  it("stays silent for a fully resumed group carrying piReviews", () => {
    const completed = new Map<string, StoredDetectorResult>([
      [resumeKey(GROUP, streamKeyOf("oss", undefined)), { findings: [] }],
      [
        resumeKey(GROUP, streamKeyOf("pi", undefined)),
        { findings: [], piReviews: [REVIEW] },
      ],
    ]);
    const events: GroupCompleted[] = [];
    emitIfFresh(
      GROUP,
      scan({
        piReviews: [REVIEW],
        perStream: new Map([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
      scopeFor(completed, events),
    );
    expect(events).toEqual([]);
  });

  it("emits a group whose pi stream checked fresh", () => {
    const completed = new Map<string, StoredDetectorResult>([
      [resumeKey(GROUP, streamKeyOf("oss", undefined)), { findings: [] }],
    ]);
    const events: GroupCompleted[] = [];
    emitIfFresh(
      GROUP,
      scan({
        perStream: new Map([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
      scopeFor(completed, events),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.resumeKeys).toEqual([
      resumeKey(GROUP, streamKeyOf("pi", undefined)),
    ]);
  });
});
