import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installIntersectionObserver } from "../../test-utils/fake-io.js";
import { CopyPath } from "./copy-path.js";

const testCase1 = async (): Promise<void> => {
  installIntersectionObserver();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<CopyPath path="/work/sample-app" />);
  fireEvent.click(screen.getByRole("button", { name: "Copy path: /work/sample-app" }));
  await vi.waitFor(() => {
    expect(writeText).toHaveBeenCalledWith("/work/sample-app");
  });
};

const testCase2 = (): void => {
  installIntersectionObserver();
  vi.stubGlobal("navigator", {});
  render(<CopyPath path="/work/sample-app" />);
  expect(() =>
    fireEvent.click(screen.getByRole("button", { name: "Copy path: /work/sample-app" })),
  ).not.toThrow();
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CopyPath", () => {
  it("copies the path to the clipboard", testCase1);

  it("stays quiet without a clipboard", testCase2);
});
