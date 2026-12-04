import { describe, expect, it } from "vitest";

import { hasUserinfoQueryOrFragment } from "./gate-url.js";

describe("hasUserinfoQueryOrFragment", () => {
  it("flags userinfo, query and fragment, even when empty", () => {
    for (const url of [
      "http://user@127.0.0.1:8009",
      "http://user:pass@gate.example/v1",
      "https://gate.example/v1?token=T",
      "https://gate.example/v1?",
      "https://gate.example/v1#frag",
      "https://gate.example/v1#",
      // An empty userinfo still stores a stray '@' verbatim.
      "http://@127.0.0.1:8009",
      "http://:@127.0.0.1:8009/v1",
    ]) {
      expect(hasUserinfoQueryOrFragment(url), url).toBe(true);
    }
  });

  it("accepts a plain address and leaves unparseable input to other checks", () => {
    for (const url of [
      "http://127.0.0.1:8009",
      "http://localhost:8009/v1",
      "https://gate.example/v1/",
      "not a url",
    ]) {
      expect(hasUserinfoQueryOrFragment(url), url).toBe(false);
    }
  });
});
