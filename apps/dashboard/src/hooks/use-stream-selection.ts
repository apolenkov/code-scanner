import { useState } from "react";

import type { StreamSelection } from "../components/stream-checkboxes.js";
import type { UrlState } from "../model/url-state.js";
import {
  clearAgwAuthFailed,
  saveStoredSelection,
} from "./use-stream-memory.js";
import type { NavMode } from "./use-url-state.js";

/** OSS tool selection + the URL sync behind StreamCheckboxes. */
export const useStreamSelection = (
  setUrl: (patch: Partial<UrlState>, mode: NavMode) => void,
) => {
  const [ossTools, setOssTools] = useState<readonly string[]>([]);
  const updateSelection = (next: StreamSelection): void => {
    setUrl({ streams: next.streams }, "replace");
    setOssTools(next.ossTools);
    saveStoredSelection({ streams: next.streams, ossTools: next.ossTools });
    if (next.streams.includes("agw")) clearAgwAuthFailed();
  };
  return { ossTools, setOssTools, updateSelection };
};
