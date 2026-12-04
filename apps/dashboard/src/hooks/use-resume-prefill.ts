import { useEffect, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { StreamOption, StreamOptions } from "../api/types.js";
import type { UrlState } from "../model/url-state.js";
import type { NavMode } from "./use-url-state.js";

/** One-time form prefill from the resumed scan (path, streams, oss tools).
 * Runs once per `?resume=` id so operator edits after the prefill survive. */

type ScanDetail = Awaited<ReturnType<DashboardApi["scan"]>>;

const defaultOssTools = (option: StreamOption | undefined): string[] =>
  (option?.tools ?? []).filter(
    (tool) => option?.toolPreflight?.[tool]?.ok !== false,
  );

export const useResumePrefill = (
  resources: {
    readonly resume: { readonly data: ScanDetail | null | undefined };
    readonly streamOptions: { readonly data: StreamOptions | undefined };
  },
  url: UrlState,
  setUrl: (patch: Partial<UrlState>, mode: NavMode) => void,
  setOssTools: (tools: readonly string[]) => void,
): void => {
  const { data: detail } = resources.resume;
  const { data: streamOptions } = resources.streamOptions;
  const prefilledFields = useRef<string | null>(null);
  const prefilledTools = useRef<string | null>(null);
  useEffect(
    function prefillResumedScan() {
      if (detail === null || detail === undefined || url.resume === null)
        return;
      const streams = detail.request?.streams ?? [...detail.streams];
      const savedTools = detail.request?.ossTools;
      // URL fields settle independently from delayed OSS defaults, so a
      // late option response cannot replay the prefill over operator edits.
      if (prefilledFields.current !== url.resume) {
        prefilledFields.current = url.resume;
        setUrl({ path: detail.targetDir, streams }, "replace");
      }
      if (prefilledTools.current === url.resume) return;
      if (
        streams.includes("oss") &&
        savedTools === undefined &&
        streamOptions === undefined
      )
        return;
      prefilledTools.current = url.resume;
      const oss = streamOptions?.options.find((option) => option.id === "oss");
      setOssTools(savedTools ?? defaultOssTools(oss));
    },
    [detail, streamOptions, setOssTools, setUrl, url.resume],
  );
};
