import { describe, expect, it } from "vitest";

import { streamLabel } from "./stream-labels.js";

describe("streamLabel", () => {
  it("names the known streams", () => {
    expect(streamLabel("agw")).toBe("Anonymization gateway");
    expect(streamLabel("pi")).toBe("Pi");
  });

  it.each(["custom-detector", "constructor", "toString"])("keeps the unknown id %s", (stream) => {
    expect(streamLabel(stream)).toBe(stream);
  });
});
