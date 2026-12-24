import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../api/http-api/http-api.js";
import type { ContextResponse } from "../../../api/types.js";
import { ContextBlock } from "./context-block.js";

const testCase1 = (): void => {
  render(
    <ContextBlock
      path="docs/CONTEXT.md"
      excerpt="Ба…В. [13]"
      response={response("Contact: Баранов А. В. (platform)")}
      status="loaded"
      error={undefined}
      where={where}
      onRetry={vi.fn()}
    />,
  );
  const group = screen.getByRole("group");
  expect(group.getAttribute("aria-label")).toContain("432 to 434");
  const current = screen.getByText("finding line").closest("li");
  expect(current?.getAttribute("aria-current")).toBe("true");
  expect(current?.textContent).toContain("▶");
  expect(screen.getByText("Баранов А. В.").tagName).toBe("MARK");
  expect(screen.getByText(/line truncated/)).toBeDefined();
  expect(screen.getByText(/read from your repository and is not stored/)).toBeDefined();
};

const testCase2 = (): void => {
  const { container } = render(
    <ContextBlock
      path="docs/CONTEXT.md"
      excerpt="Ба…В. [13]"
      response={response("Contact: nobody here")}
      status="loaded"
      error={undefined}
      where={where}
      onRetry={vi.fn()}
    />,
  );
  const numbers = container.querySelectorAll('span[aria-hidden="true"]');
  expect(numbers.length).toBeGreaterThan(0);
  numbers.forEach((number) => {
    expect(number.className).toMatch(/select-none/);
  });
};

const testCase3 = (): void => {
  render(
    <ContextBlock
      path="docs/CONTEXT.md"
      excerpt="…"
      response={response('<img src=x onerror="alert(1)">')}
      status="loaded"
      error={undefined}
      where={where}
      onRetry={vi.fn()}
    />,
  );
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByText(/onerror/)).toBeDefined();
};

const testCase4 = (): void => {
  const onRetry = vi.fn();
  const { rerender } = render(
    <ContextBlock
      path="docs/CONTEXT.md"
      excerpt="…"
      response={undefined}
      status="error"
      error={ApiError({ code: "context-busy", message: "busy", status: 503 })}
      where={where}
      onRetry={onRetry}
    />,
  );
  expect(screen.getByRole("status")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  rerender(
    <ContextBlock
      path="docs/CONTEXT.md"
      excerpt="…"
      response={undefined}
      status="error"
      error={ApiError({ code: "context-refused", message: "refused", status: 422 })}
      where={where}
      onRetry={onRetry}
    />,
  );
  expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
  expect(screen.getByRole("status").textContent).not.toContain("433: ");
};

const where = {
  path: "docs/CONTEXT.md",
  line: 433,
  headSha: "a1b2c3d",
} as const;

const response = (text: string): ContextResponse => ({
  hit: { start: 433, end: 433 },
  hitLine: 433,
  fileSha: "a".repeat(64),
  lines: [
    { n: 432, text: "## Contacts", truncated: false },
    { n: 433, text, truncated: false },
    { n: 434, text: "tail", truncated: true },
  ],
});

describe("ContextBlock", () => {
  it("marks the finding line beyond colour and highlights the window", testCase1);

  it("hides line numbers from assistive tech and selection", testCase2);

  it("escapes line text instead of rendering html", testCase3);

  it("offers a retry only for temporarily unavailable context", testCase4);
});
