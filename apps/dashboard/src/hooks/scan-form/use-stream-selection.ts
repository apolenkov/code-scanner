import type { Dispatch, SetStateAction } from "react";
import { useState } from "react";

import type { StreamSelection } from "../../components/scan-options/stream-checkboxes.js";
import type { UrlState } from "../../model/url-state.js";
import type { NavMode } from "../common/use-url-state.js";
import { clearAgwAuthFailed, saveStoredSelection } from "./use-stream-memory.js";

export interface StreamSelectionState {
  readonly ossTools: readonly string[];
  readonly setOssTools: Dispatch<SetStateAction<readonly string[]>>;
  readonly updateSelection: (next: StreamSelection) => void;
}

/** OSS tool selection + the URL sync behind StreamCheckboxes. */
export const useStreamSelection = (
  setUrl: (patch: Partial<UrlState>, mode: NavMode) => void,
): StreamSelectionState => {
  const [ossTools, setOssTools] = useState<readonly string[]>([]);
  const updateSelection = (next: StreamSelection): void => {
    setUrl({ streams: next.streams }, "replace");
    setOssTools(next.ossTools);
    saveStoredSelection({ streams: next.streams, ossTools: next.ossTools });
    if (next.streams.includes("agw")) clearAgwAuthFailed();
  };
  return { ossTools, setOssTools, updateSelection };
};
