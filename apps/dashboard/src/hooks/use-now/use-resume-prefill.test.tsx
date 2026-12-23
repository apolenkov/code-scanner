import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeDefaultUrlState, makeScanDetail } from "../../test-utils/fixtures.js";
import { useResumePrefill } from "./use-resume-prefill.js";

const testCase1 = (): void => {
  const setUrl = vi.fn();
  const setOssTools = vi.fn();

  renderHook(() => {
    useResumePrefill({
      resources: {
        resume: {
          data: makeScanDetail({ targetDir: "/repo", streams: ["oss"] }),
        },
        streamOptions: { data: undefined },
      },
      url: { ...makeDefaultUrlState(), resume: "resume-1" },
      setUrl,
      setOssTools,
    });
  });

  // The option list is only needed for the OSS-tools default: a failed or
  // never-settling request must not swallow the path/streams prefill.
  expect(setUrl).toHaveBeenCalledWith({ path: "/repo", streams: ["oss"] }, "replace");
  expect(setOssTools).not.toHaveBeenCalled();
};

describe("useResumePrefill", () => {
  it("prefills path and streams even when the option list never arrives", testCase1);
});
