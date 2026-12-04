import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installIntersectionObserver } from "../test-utils/fake-io.js";
import { CopyPath } from "./copy-path.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CopyPath", () => {
  it("copies the path to the clipboard", async () => {
    installIntersectionObserver();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<CopyPath path="/work/sample-app" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Copy path: /work/sample-app" }),
    );
    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("/work/sample-app"),
    );
  });

  it("stays quiet without a clipboard", () => {
    installIntersectionObserver();
    vi.stubGlobal("navigator", {});
    render(<CopyPath path="/work/sample-app" />);
    expect(() =>
      fireEvent.click(
        screen.getByRole("button", { name: "Copy path: /work/sample-app" }),
      ),
    ).not.toThrow();
  });
});
