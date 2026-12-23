import { useEffect, useReducer } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { StreamOption, StreamOptions } from "../../api/types.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import type { NavMode } from "../use-type-ahead/use-url-state.js";

/** One-time form prefill from the resumed scan (path, streams, oss tools).
 * Runs once per `?resume=` id so operator edits after the prefill survive. */

type ScanDetail = Awaited<ReturnType<DashboardApi["scan"]>>;

const defaultOssTools = (option: StreamOption | undefined): string[] =>
  (option?.tools ?? []).filter((tool) => option?.toolPreflight?.[tool]?.ok !== false);

export interface ResumePrefillDeps {
  readonly resources: {
    readonly resume: { readonly data: ScanDetail | null | undefined };
    readonly streamOptions: { readonly data: StreamOptions | undefined };
  };
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly setOssTools: (tools: readonly string[]) => void;
}

const nextKey = (_current: string | null, next: string): string | null => next;

export const useResumePrefill = (deps: ResumePrefillDeps): void => {
  const { resources, url, setUrl, setOssTools } = deps;
  const { data: detail } = resources.resume;
  const { data: streamOptions } = resources.streamOptions;
  const [prefilledFields, setPrefilledFields] = useReducer(nextKey, null);
  const [prefilledTools, setPrefilledTools] = useReducer(nextKey, null);
  useEffect(
    function prefillResumedScan() {
      if (detail === null || detail === undefined || url.resume === null) return;
      const { request } = detail;
      const streams = request?.streams ?? [...detail.streams];
      const savedTools = request?.ossTools;
      // URL fields settle independently from delayed OSS defaults, so a
      // late option response cannot replay the prefill over operator edits.
      if (prefilledFields !== url.resume) {
        setPrefilledFields(url.resume);
        setUrl({ path: detail.targetDir, streams }, "replace");
      }
      if (prefilledTools === url.resume) return;
      if (streams.includes("oss") && savedTools === undefined && streamOptions === undefined)
        return;
      setPrefilledTools(url.resume);
      const oss = streamOptions?.options.find((option) => option.id === "oss");
      setOssTools(savedTools ?? defaultOssTools(oss));
    },
    [detail, streamOptions, setOssTools, setUrl, url.resume, prefilledFields, prefilledTools],
  );
};
