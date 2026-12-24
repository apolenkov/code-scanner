import { afterEach, describe, expect, it, vi } from "vitest";

import { clearStopRequest, requestStop } from "../exit-code/exit-codes.js";
import { onOutputError } from "./output-errors.js";

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

afterEach(() => {
  clearStopRequest();
});

describe("onOutputError", () => {
  it("ends quietly with 0 when the reader closes the pipe", () => {
    const exit = vi.fn();
    onOutputError(errno("EPIPE"), exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("rethrows other stream errors", () => {
    const exit = vi.fn();
    expect(() => {
      onOutputError(errno("EIO"), exit);
    }).toThrow("EIO");
    expect(exit).not.toHaveBeenCalled();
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
