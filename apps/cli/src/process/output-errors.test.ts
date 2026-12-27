import { afterEach, describe, expect, it, vi } from "vitest";

import { clearStopRequest, requestStop } from "../exit-code/exit-codes.js";
import { onOutputError } from "./output-errors.js";

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

afterEach(() => {
  clearStopRequest();
});

describe("onOutputError", () => {
  it.each(["EPIPE", "EIO", "ENOSPC"])("records %s as an output failure", (code) => {
    const record = vi.fn();
    onOutputError(errno(code), record);
    expect(record).toHaveBeenCalledExactlyOnceWith(2);
  });

  it.each(["EPIPE", "EIO"])(
    "drops %s after a stop signal so the stop keeps its 128+N code",
    (code) => {
      requestStop();
      const exit = vi.fn();
      expect(() => {
        onOutputError(errno(code), exit);
      }).not.toThrow();
      expect(exit).not.toHaveBeenCalled();
    },
  );
});
