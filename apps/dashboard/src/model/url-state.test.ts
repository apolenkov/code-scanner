import { describe, expect, it } from "vitest";

import { makeDefaultUrlState } from "../test-utils/fixtures.js";
import type { UrlState } from "./url-state.js";
import { parseUrlState, serializeUrlState } from "./url-state.js";

const testCase1 = (): void => {
  expect(parseUrlState("")).toEqual(DEFAULT_URL_STATE);
  expect(parseUrlState("?")).toEqual(DEFAULT_URL_STATE);
};

const testCase2 = (): void => {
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
};

const testCase3 = (): void => {
  const state = parseUrlState(
    "?view=new&path=%2Fhome%2Fop%2Frepo&streams=agw%2Coss&deadline=07%3A00&resume=scan-9",
  );
  expect(state.view).toBe("new");
  expect(state.path).toBe("/home/op/repo");
  expect(state.streams).toEqual(["agw", "oss"]);
  expect(state.deadline).toBe("07:00");
  expect(state.resume).toBe("scan-9");
};

const testCase4 = (): void => {
  expect(parseUrlState("?view=projects").view).toBe("projects");
};

const testCase5 = (): void => {
  const state = parseUrlState("?group=bogus&sort=bogus&view=banana&deadline=later");
  expect(state.group).toBe("kind");
  expect(state.sort).toBe("severity");
  expect(state.view).toBe("history");
  expect(state.deadline).toBeNull();
};

const testCase6 = (): void => {
  expect(parseUrlState("?streams=agw,,oss,").streams).toEqual(["agw", "oss"]);
  expect(parseUrlState("?streams=").streams).toEqual([]);
};

const testCase7 = (): void => {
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
};

const testCase8 = (): void => {
  const state: UrlState = {
    ...DEFAULT_URL_STATE,
    view: "new",
    path: "/home/op/repo",
    streams: ["oss", "agw"],
    deadline: "23:30",
    resume: "scan-9",
  };
  expect(parseUrlState(serializeUrlState(state))).toEqual(state);
};

const testCase9 = (): void => {
  const state: UrlState = { ...DEFAULT_URL_STATE, view: "projects" };
  expect(parseUrlState(serializeUrlState(state))).toEqual(state);
};

const testCase10 = (): void => {
  expect(serializeUrlState(DEFAULT_URL_STATE)).toBe("");
};

const testCase11 = (): void => {
  const query = serializeUrlState({ ...DEFAULT_URL_STATE, scan: "7" });
  expect(query).toBe("?scan=7");
};

const DEFAULT_URL_STATE = makeDefaultUrlState();

describe("parseUrlState", () => {
  it("returns defaults for an empty query", testCase1);

  it("parses a deep-linked scan detail with filters", testCase2);

  it("parses the new-scan view parameters", testCase3);

  it("parses the projects view", testCase4);

  it("falls back to defaults for invalid values", testCase5);

  it("drops empty stream segments", testCase6);
});

describe("serializeUrlState", () => {
  it("round-trips a full state", testCase7);

  it("round-trips a new-scan state", testCase8);

  it("round-trips a projects state", testCase9);

  it("serializes the default state to an empty query", testCase10);

  it("omits default and empty values", testCase11);
});

it("round-trips an explicit byte folder and its readable query separately", () => {
  const state = { ...DEFAULT_URL_STATE, tq: "caf\\xE9", treeFolder: ".git/[bytes:636166e9]" };
  expect(parseUrlState(serializeUrlState(state))).toEqual(state);
  expect(parseUrlState("?tq=src").treeFolder).toBeUndefined();
});
