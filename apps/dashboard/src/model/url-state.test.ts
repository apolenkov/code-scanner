import { describe, expect, it } from "vitest";

import { makeDefaultUrlState } from "../test-utils/fixtures.js";
import type { UrlState } from "./url-state.js";
import { parseUrlState, serializeUrlState } from "./url-state.js";

const DEFAULT_URL_STATE = makeDefaultUrlState();

describe("parseUrlState", () => {
  it("returns defaults for an empty query", () => {
    expect(parseUrlState("")).toEqual(DEFAULT_URL_STATE);
    expect(parseUrlState("?")).toEqual(DEFAULT_URL_STATE);
  });

  it("parses a deep-linked scan detail with filters", () => {
    const state = parseUrlState(
      "?scan=42&group=file&sort=source&kind=person-name&detector=oss&severity=high&verdict=flagged&q=Ivanov&tq=cli&file=src%2Fa.ts",
    );
    expect(state).toEqual({
      ...DEFAULT_URL_STATE,
      scan: "42",
      group: "file",
      sort: "source",
      kind: "person-name",
      detector: "oss",
      severity: "high",
      verdict: "flagged",
      q: "Ivanov",
      tq: "cli",
      file: "src/a.ts",
    });
  });

  it("parses the new-scan view parameters", () => {
    const state = parseUrlState(
      "?view=new&path=%2Fhome%2Fop%2Frepo&streams=agw%2Coss&deadline=07%3A00&resume=scan-9",
    );
    expect(state.view).toBe("new");
    expect(state.path).toBe("/home/op/repo");
    expect(state.streams).toEqual(["agw", "oss"]);
    expect(state.deadline).toBe("07:00");
    expect(state.resume).toBe("scan-9");
  });

  it("parses the projects view", () => {
    expect(parseUrlState("?view=projects").view).toBe("projects");
  });

  it("falls back to defaults for invalid values", () => {
    const state = parseUrlState(
      "?group=bogus&sort=bogus&view=banana&deadline=later",
    );
    expect(state.group).toBe("kind");
    expect(state.sort).toBe("severity");
    expect(state.view).toBe("history");
    expect(state.deadline).toBeNull();
  });

  it("drops empty stream segments", () => {
    expect(parseUrlState("?streams=agw,,oss,").streams).toEqual(["agw", "oss"]);
    expect(parseUrlState("?streams=").streams).toEqual([]);
  });
});

describe("serializeUrlState", () => {
  it("round-trips a full state", () => {
    const state: UrlState = {
      view: "history",
      scan: "42",
      group: "file",
      sort: "source",
      kind: "person-name",
      detector: "oss",
      severity: "high",
      verdict: "flagged",
      q: "Ivanov",
      tq: "cli",
      file: "src/a.ts",
      repo: "erp",
      path: null,
      streams: ["agw", "oss"],
      deadline: "07:00",
      resume: null,
      add: null,
    };
    const reparsed = parseUrlState(serializeUrlState(state));
    expect(reparsed).toEqual(state);
  });

  it("round-trips a new-scan state", () => {
    const state: UrlState = {
      ...DEFAULT_URL_STATE,
      view: "new",
      path: "/home/op/repo",
      streams: ["oss", "agw"],
      deadline: "23:30",
      resume: "scan-9",
    };
    expect(parseUrlState(serializeUrlState(state))).toEqual(state);
  });

  it("round-trips a projects state", () => {
    const state: UrlState = { ...DEFAULT_URL_STATE, view: "projects" };
    expect(parseUrlState(serializeUrlState(state))).toEqual(state);
  });

  it("serializes the default state to an empty query", () => {
    expect(serializeUrlState(DEFAULT_URL_STATE)).toBe("");
  });

  it("omits default and empty values", () => {
    const query = serializeUrlState({ ...DEFAULT_URL_STATE, scan: "7" });
    expect(query).toBe("?scan=7");
  });
});
