import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PiPinStatus } from "./pin-status.js";

afterEach(cleanup);

const provenance = (
  over: Partial<{
    modelRevision: string;
    routeFingerprint: string;
  }> = {},
) => ({
  providerId: "opencode",
  modelId: "qwen3.8",
  modelRevision: "rev-1",
  routeFingerprint: "route-1",
  detectorVersion: "pi@0.7.0",
  contractVersion: "pi-review-v1",
  ...over,
});

describe("PiPinStatus", () => {
  it.each(
    [
      "unknown",
      "latest",
      "kev-latest",
      "",
      "bad pin",
      "-invalid",
      "a".repeat(129),
    ].flatMap((value) => [
      { modelRevision: value, routeFingerprint: "route-1" },
      { modelRevision: "rev-1", routeFingerprint: value },
    ]),
  )(
    "does not promise reuse for $modelRevision / $routeFingerprint",
    (identities) => {
      render(<PiPinStatus provenance={provenance(identities)} />);
      expect(screen.getByLabelText("Pi pin status").textContent).toContain(
        "not pinned",
      );
    },
  );

  it("reports pinned when both identities are known", () => {
    render(<PiPinStatus provenance={provenance()} />);
    expect(screen.getByLabelText("Pi pin status").textContent).toContain(
      "Pi revision: pinned.",
    );
  });
});
