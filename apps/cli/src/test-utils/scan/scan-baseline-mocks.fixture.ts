import type * as codescanDetectors from "@codescan/detectors";
import type * as codescanHistory from "@codescan/history";

import { updateField } from "./mutable-fixture.js";
export const historyPath = { value: "" };

export const detectorBuilds = { count: 0 };

export const historyMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof codescanHistory>();
  return { ...actual, defaultHistoryPath: () => historyPath.value };
};

export const detectorsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof codescanDetectors>();
  return {
    ...actual,
    createOssDetector: () => {
      updateField(detectorBuilds, "count", (currentValue) => currentValue + 1);
      return {
        id: "oss",
        version: "oss@fixture",
        close: () => Promise.resolve(),
        scan: ({ item }: { readonly item: { readonly text: string } }) =>
          Promise.resolve(
            item.text === "fail-now\n"
              ? { status: "error" as const, code: "fixture-check-failed" }
              : {
                  status: "ok" as const,
                  findings: item.text
                    .split("\n")
                    .flatMap((line, index) => lineFindings(line, index)),
                },
          ),
      };
    },
  };
};

export const preflightMock = (): Record<string, unknown> => ({
  runPreflight: () => Promise.resolve({ issues: [], notes: [], hints: [] }),
});

export const viewerTemplateMock = (): Record<string, unknown> => ({
  loadHtmlTemplate: () => Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
});

function lineFindings(
  line: string,
  index: number,
): {
  kind: "credential-secret";
  excerpt: string;
  span: { startLine: number; endLine: number };
  confidence: "high";
  detectorVersion: string;
}[] {
  if (line === "stop-now") process.emit("SIGINT");
  const word = /^secret:(\w+)$/.exec(line)?.[1];
  return word === undefined
    ? []
    : [
        {
          kind: "credential-secret" as const,
          excerpt: word,
          span: { startLine: index + 1, endLine: index + 1 },
          confidence: "high" as const,
          detectorVersion: "oss@fixture",
        },
      ];
}
