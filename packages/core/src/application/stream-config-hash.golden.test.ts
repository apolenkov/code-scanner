// Compatibility pin (ADR 0009): the stream-config digest is the cache key and
// resume fingerprint component. These literals must survive the removal of
// the Laya stream and `triage` mode, or every cache entry and resumable
// scan is invalidated.

import { describe, expect, it } from "vitest";

import { streamConfigHash } from "./stream-config-hash.js";

const base = {
  internalDomains: [],
  roster: [],
  maxFileBytes: 1_048_576,
} as const;

describe("streamConfigHash golden values", () => {
  it("pins the default configuration", () => {
    expect(streamConfigHash({ ...base, streams: ["oss"] })).toBe(
      "7a69dd577fe2f31ed84c33ca92b68e4354c3fb73cb826a06bcd7dd6fe854836a",
    );
  });

  it("pins full mode with agw, pi and oss", () => {
    const hash = streamConfigHash({
      ...base,
      streams: ["agw", "pi", "oss"],
    });
    expect(hash).toBe(
      "59b9916044028f919d04fd62642ffdf22ffa07b564b25d94414c06711b37b9f9",
    );
    expect(streamConfigHash({ ...base, streams: ["agw", "pi", "oss"] })).toBe(
      hash,
    );
  });
});
