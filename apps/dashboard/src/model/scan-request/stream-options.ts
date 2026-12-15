import type { ApiScanDetail, StreamOption } from "../../api/types.js";

/** Stream keys a scan already covers. The initial request resolves to
 * exact keys — `oss` without ossTools means the full tool set, a subset
 * becomes `oss:<tool>` keys — and each completed add-stream run covers
 * its own key. `scans.streams` holds requested ids plus completed-run
 * marks, so it still counts for non-oss ids and for rows without a
 * request snapshot. Its bare "oss" mark cannot tell a full run from one
 * `oss:<tool>` add, so a stored request resolves the tools instead. */
const coveredStreamKeys = (scan: ApiScanDetail): ReadonlySet<string> => {
  const request = scan.request;
  return new Set([
    ...scan.streams.filter((stream) => stream !== "oss" || request === null),
    ...(request?.streams ?? []).flatMap((stream): string[] => {
      if (stream !== "oss") return [stream];
      return request?.ossTools === undefined
        ? ["oss"]
        : request.ossTools.map((tool) => `oss:${tool}`);
    }),
    ...scan.runs.flatMap((run): string[] => {
      if (run.kind !== "stream" || run.status !== "completed") return [];
      const key = run.streamKey ?? run.detectorId;
      return key === undefined ? [] : [key];
    }),
  ]);
};

/** Keep OSS tool coverage separate from the base detector stream. */
export const findMissingStreams = (
  scan: ApiScanDetail | undefined,
  options: readonly StreamOption[],
): readonly StreamOption[] => {
  if (scan === undefined) return [];
  const covered = coveredStreamKeys(scan);
  return options.flatMap<StreamOption>((option) => {
    if (option.id === "oss" && option.tools !== undefined) {
      return option.tools
        .filter((tool) => !covered.has("oss") && !covered.has(`oss:${tool}`))
        .map((tool) => ({
          ...option,
          id: `oss:${tool}`,
          label: tool === "fio" ? "fio names" : tool,
          tools: [tool],
          ...(option.toolPreflight?.[tool] === undefined
            ? {}
            : { preflight: option.toolPreflight[tool] }),
        }));
    }
    return covered.has(option.id) ? [] : [option];
  });
};
