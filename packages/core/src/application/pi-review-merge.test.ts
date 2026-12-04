import { describe, expect, it } from "vitest";

import type {
  Finding,
  PiFindingReview,
  PiReviewProvenance,
} from "../domain/finding.js";
import { mergePiReviews } from "./pi-review-merge.js";

const PROVENANCE: PiReviewProvenance = {
  providerId: "provider-b",
  modelId: "model-b",
  modelRevision: "rev-b",
  routeFingerprint: "route-b",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
};

const review = (
  overrides: Partial<Omit<PiFindingReview, "provenance">> & {
    readonly provenance?: Partial<PiReviewProvenance>;
  } = {},
): PiFindingReview => {
  const { provenance, ...rest } = overrides;
  return {
    sourceId: "src-1",
    findingId: "f-b",
    sourceDetector: "pi",
    verdict: "confirm",
    reason: "supported",
    span: { startLine: 5, endLine: 9 },
    ...rest,
    provenance: { ...PROVENANCE, ...provenance },
  };
};

const member = (piReviews?: readonly PiFindingReview[]): Finding => ({
  id: "f-0",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "low",
  excerpt: "Ив…в:11",
  confidence: "low",
  detectorVersion: "pi@1.0.0",
  ...(piReviews === undefined ? {} : { piReviews }),
});

/** Merges the two reviews in both input orders, as separate members. */
const mergeBothOrders = (a: PiFindingReview, b: PiFindingReview) => ({
  forward: mergePiReviews([member([a]), member([b])]),
  reverse: mergePiReviews([member([b]), member([a])]),
});

describe("mergePiReviews", () => {
  it("returns an empty list for no members or members without piReviews", () => {
    expect(mergePiReviews([])).toEqual([]);
    expect(mergePiReviews([member(), member([])])).toEqual([]);
  });

  it("treats a member without piReviews as empty next to one that has them", () => {
    const only = review();
    expect(mergePiReviews([member(), member([only])])).toEqual([only]);
  });

  it("keeps a single review untouched", () => {
    const only = review({ verdict: "uncertain", reason: "ambiguous" });
    expect(mergePiReviews([member([only])])).toEqual([only]);
  });

  describe("verdict caution: confirm > uncertain > dispute", () => {
    const confirm = review({ verdict: "confirm" });
    const uncertain = review({ verdict: "uncertain", reason: "ambiguous" });
    const dispute = review({ verdict: "dispute", reason: "false-positive" });

    it.each([
      ["confirm", confirm, "dispute", dispute],
      ["confirm", confirm, "uncertain", uncertain],
      ["uncertain", uncertain, "dispute", dispute],
    ] as const)(
      "%s wins over %s in either input order",
      (_winnerName, winner, _loserName, loser) => {
        const { forward, reverse } = mergeBothOrders(winner, loser);
        expect(forward).toEqual([winner]);
        expect(reverse).toEqual([winner]);
      },
    );

    it("resolves reviews of one member the same way as reviews across members", () => {
      expect(mergePiReviews([member([dispute, uncertain, confirm])])).toEqual([
        confirm,
      ]);
    });
  });

  describe("tiebreaks below an equal verdict: the smaller value wins, order-free", () => {
    const base = review();
    const cases: readonly (readonly [
      string,
      PiFindingReview,
      PiFindingReview,
    ])[] = [
      [
        "reason",
        review({ reason: "ambiguous" }),
        review({ reason: "supported" }),
      ],
      [
        "span.startLine",
        review({ span: { startLine: 2, endLine: 9 } }),
        review({ span: { startLine: 3, endLine: 9 } }),
      ],
      [
        "span.endLine",
        review({ span: { startLine: 5, endLine: 8 } }),
        review({ span: { startLine: 5, endLine: 12 } }),
      ],
      ["findingId", review({ findingId: "f-a" }), review({ findingId: "f-c" })],
      [
        "sourceDetector",
        review({ sourceDetector: "oss" }),
        review({ sourceDetector: "pi" }),
      ],
      [
        "provenance.providerId",
        review({ provenance: { providerId: "provider-a" } }),
        base,
      ],
      [
        "provenance.modelId",
        review({ provenance: { modelId: "model-a" } }),
        base,
      ],
      [
        "provenance.modelRevision",
        review({ provenance: { modelRevision: "rev-a" } }),
        base,
      ],
      [
        "provenance.routeFingerprint",
        review({ provenance: { routeFingerprint: "route-a" } }),
        base,
      ],
      [
        "provenance.detectorVersion",
        review({ provenance: { detectorVersion: "pi@0.9.0" } }),
        base,
      ],
    ];

    it.each(cases)("%s", (_field, smaller, larger) => {
      const { forward, reverse } = mergeBothOrders(smaller, larger);
      expect(forward).toEqual([smaller]);
      expect(reverse).toEqual([smaller]);
    });

    it("the verdict outranks every lower tiebreak", () => {
      // The confirm has the larger reason and span, yet still wins.
      const confirm = review({
        verdict: "confirm",
        reason: "supported",
        span: { startLine: 9, endLine: 20 },
        findingId: "f-z",
      });
      const uncertain = review({
        verdict: "uncertain",
        reason: "ambiguous",
        span: { startLine: 1, endLine: 2 },
        findingId: "f-a",
      });
      const { forward, reverse } = mergeBothOrders(uncertain, confirm);
      expect(forward).toEqual([confirm]);
      expect(reverse).toEqual([confirm]);
    });
  });

  it("returns one winner per source, sorted by sourceId regardless of input order", () => {
    const zeta = review({ sourceId: "src-zeta", findingId: "f-z" });
    const alpha = review({ sourceId: "src-alpha", findingId: "f-a" });
    const beta = review({ sourceId: "src-beta", findingId: "f-b" });
    const alphaDisputed = review({
      sourceId: "src-alpha",
      findingId: "f-a2",
      verdict: "dispute",
      reason: "false-positive",
    });
    const forward = mergePiReviews([
      member([zeta, alphaDisputed]),
      member([beta, alpha]),
    ]);
    const reverse = mergePiReviews([
      member([alpha, beta]),
      member([alphaDisputed, zeta]),
    ]);
    expect(forward).toEqual([alpha, beta, zeta]);
    expect(reverse).toEqual(forward);
  });

  it("sorts sources by UTF-16 code units: uppercase before lowercase", () => {
    const lower = review({ sourceId: "a-src" });
    const upper = review({ sourceId: "Z-src" });
    expect(mergePiReviews([member([lower, upper])])).toEqual([upper, lower]);
  });

  it("does not mutate the input findings or their review arrays", () => {
    const reviews = [
      review({ verdict: "dispute", reason: "false-positive" }),
      review({ verdict: "confirm" }),
    ];
    const members = [member(reviews)];
    const snapshot = JSON.stringify(members);
    mergePiReviews(members);
    expect(JSON.stringify(members)).toBe(snapshot);
  });
});
