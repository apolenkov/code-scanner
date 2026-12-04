import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/dashboard-api.js";
import { ApiError } from "../../api/http-api.js";
import type { ContextResponse } from "../../api/types.js";
import type { FindingContextDeps } from "./context-part.js";
import { FindingCard } from "./finding-card.js";

const finding = {
  id: "abc123",
  paths: ["apps/cli/src/ui-run.ts"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "high",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Во…рь [12]",
  confidence: "high",
  detectorVersion: "1.4",
} as const;

const noop = vi.fn();

const contextBody = (text: string): ContextResponse => ({
  hit: { start: 12, end: 12 },
  hitLine: 12,
  fileSha: "a".repeat(64),
  lines: [{ n: 12, text, truncated: false }],
});

const depsOf = (api: DashboardApi, available = true): FindingContextDeps => ({
  api,
  scanId: "s1",
  available,
  headSha: "a1b2c3d",
});

const apiWith = (impl: DashboardApi["context"]) =>
  ({ context: vi.fn(impl) }) as unknown as DashboardApi;

describe("FindingCard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the selected path for context and copy on a deduped finding", async () => {
    const context = vi.fn(() => Promise.resolve(contextBody("line in b")));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const onCopied = vi.fn();
    render(
      <FindingCard
        finding={{
          ...finding,
          severity: "medium",
          paths: ["src/a.ts", "src/b.ts"],
        }}
        onCopied={onCopied}
        context={depsOf(apiWith(context))}
        selectedPath="src/b.ts"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    await waitFor(() => expect(screen.getByText("line in b")).toBeDefined());
    expect(context).toHaveBeenCalledWith("s1", "src/b.ts", 12);
    fireEvent.click(screen.getByRole("button", { name: /Copy path:line/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("src/b.ts:12"));
    expect(onCopied).toHaveBeenCalledWith("Copied");
  });

  it("shows the masked excerpt with the character count", () => {
    render(<FindingCard finding={{ ...finding }} onCopied={noop} />);
    expect(screen.getByText(/Во…рь/)).toBeDefined();
    expect(screen.getByText(/12 characters/)).toBeDefined();
  });

  it("hides short values without a length", () => {
    render(
      <FindingCard finding={{ ...finding, excerpt: "…" }} onCopied={noop} />,
    );
    expect(screen.getByText(/short value, fully hidden/)).toBeDefined();
  });

  it("copies path:line without crashing when clipboard is missing", () => {
    const onCopied = vi.fn();
    render(<FindingCard finding={{ ...finding }} onCopied={onCopied} />);
    fireEvent.click(screen.getByRole("button", { name: /Copy path:line/ }));
    return vi.waitFor(() => expect(onCopied).toHaveBeenCalled());
  });

  it("orders Why, Found, context, Do and technical details", () => {
    const api = apiWith(() => Promise.resolve(contextBody("hidden line")));
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(api)}
      />,
    );
    const why = screen.getByText(/real person's name/);
    const found = screen.getByText(/12 characters/);
    const button = screen.getByRole("button", { name: "Show in context" });
    const fix = screen.getByText(/test data or a real person/);
    const tech = screen.getByText("How it was found");
    for (const [first, second] of [
      [why, found],
      [found, button],
      [button, fix],
      [fix, tech],
    ] as const) {
      expect(
        first.compareDocumentPosition(second) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(button.getAttribute("aria-keyshortcuts")).toBe("c");
    expect(button.getAttribute("aria-controls")).toBe("ctx-abc123");
  });

  it("asks before showing a high-severity line and keeps it out of the DOM", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("live secret line")),
    );
    const api = apiWith(context);
    render(
      <FindingCard
        finding={{ ...finding }}
        onCopied={noop}
        context={depsOf(api)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    expect(screen.getByText(/may contain a live secret/)).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel" }),
    );
    expect(context).not.toHaveBeenCalled();
    expect(screen.queryByText("live secret line")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show line" }));
    await waitFor(() =>
      expect(screen.getByText("live secret line")).toBeDefined(),
    );
    expect(context).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status", { name: "" })).toBeDefined();
    const current = screen.getByText("finding line").closest("li");
    expect(current?.getAttribute("aria-current")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Hide context" }));
    await waitFor(() =>
      expect(screen.queryByText("live secret line")).toBeNull(),
    );
  });

  it("returns to idle when the confirmation is cancelled", () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("live secret line")),
    );
    render(
      <FindingCard
        finding={{ ...finding }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("button", { name: "Show in context" }),
    ).toBeDefined();
    expect(context).not.toHaveBeenCalled();
  });

  it("loads directly without confirmation for lower severities", async () => {
    const context = vi.fn(() => Promise.resolve(contextBody("plain line")));
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    expect(screen.queryByText(/live secret/)).toBeNull();
    await waitFor(() => expect(screen.getByText("plain line")).toBeDefined());
    expect(context).toHaveBeenCalledTimes(1);
  });

  it("hides the button when context is unavailable", () => {
    const api = apiWith(() => Promise.resolve(contextBody("plain line")));
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(api, false)}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Show in context" }),
    ).toBeNull();
    expect(screen.getByText(/Context is off/)).toBeDefined();
  });

  it("drops the button for refused secret files without showing text", async () => {
    const context = vi.fn(() =>
      Promise.reject(new ApiError("context-refused", "refused", 422)),
    );
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    await waitFor(() =>
      expect(screen.getByText(/never displayed here/)).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: /context/i })).toBeNull();
  });

  it("retries only temporarily unavailable context", async () => {
    const busy = vi
      .fn<DashboardApi["context"]>()
      .mockRejectedValueOnce(new ApiError("context-busy", "busy", 503))
      .mockResolvedValueOnce(contextBody("recovered line"));
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(apiWith(busy))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Try again" })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByText("recovered line")).toBeDefined(),
    );
  });

  it("explains a missing file without a retry", async () => {
    const missing = vi.fn(() =>
      Promise.reject(new ApiError("not-found", "gone", 404)),
    );
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(apiWith(missing))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    await waitFor(() =>
      expect(screen.getByText(/not in scan commit a1b2c3d/)).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("removes context lines from the DOM when the card collapses", async () => {
    const context = vi.fn(() => Promise.resolve(contextBody("plain line")));
    const { container } = render(
      <FindingCard
        finding={{ ...finding, severity: "medium" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />,
    );
    await waitFor(() => expect(screen.getByText("plain line")).toBeDefined());
    const card = container.querySelector("[data-finding-card]");
    expect(card?.hasAttribute("open")).toBe(true);
    card?.removeAttribute("open");
    if (card === null) {
      throw new Error("finding card missing");
    }
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() => expect(screen.queryByText("plain line")).toBeNull());
  });
});

describe("FindingCard found value", () => {
  it("shows the unique value in Found after load", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />,
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
    const hits = screen.getAllByText("Баранов А. В.");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((node) => node.tagName === "CODE")).toBe(true);
    expect(hits.some((node) => node.tagName === "MARK")).toBe(true);
  });

  it("keeps the mask when two windows match", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("ab123456yz ab876543yz")),
    );
    render(
      <FindingCard
        finding={{ ...finding, severity: "medium", excerpt: "ab…yz [10]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
    await waitFor(() =>
      expect(screen.getByText(/exact value not isolated/)).toBeDefined(),
    );
    expect(screen.getByText(/ab…yz/)).toBeDefined();
  });

  it("keeps auto-loaded context hidden after Hide until re-expand", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const { container, rerender } = render(
      <FindingCard
        finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />,
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
    expect(context).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Hide context" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Show in context" }),
      ).toBeDefined(),
    );
    expect(screen.queryByText("Баранов А. В.")).toBeNull();
    rerender(
      <FindingCard
        finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Баранов А. В.")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Show in context" }),
    ).toBeDefined();
    expect(context).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-finding-card]")).toBeDefined();
  });

  it("removes the Found value from the DOM on collapse", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const { container } = render(
      <FindingCard
        finding={{ ...finding, severity: "medium", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />,
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
    expect(screen.getAllByText("Баранов А. В.").length).toBeGreaterThan(0);
    const card = container.querySelector("[data-finding-card]");
    if (card === null) {
      throw new Error("finding card missing");
    }
    card.removeAttribute("open");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() => expect(screen.queryByText("Баранов А. В.")).toBeNull());
  });

  it("auto-loads low on expand without a click", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const { container } = render(
      <FindingCard
        finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    expect(context).not.toHaveBeenCalled();
    const card = container.querySelector("[data-finding-card]");
    if (card === null) {
      throw new Error("finding card missing");
    }
    card.setAttribute("open", "");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() => expect(context).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
  });

  it("reuses the session window on re-expand without a second request", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const api = apiWith(context);
    const session = new Map<string, ContextResponse>();
    const { container } = render(
      <FindingCard
        finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
        onCopied={noop}
        context={{ ...depsOf(api), session }}
      />,
    );
    const card = container.querySelector("[data-finding-card]");
    if (card === null) {
      throw new Error("finding card missing");
    }
    card.setAttribute("open", "");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() => expect(context).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
    card.removeAttribute("open");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() =>
      expect(screen.queryByText(/Context loaded/)).toBeNull(),
    );
    card.setAttribute("open", "");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await waitFor(() =>
      expect(
        screen
          .getAllByText("Баранов А. В.")
          .some((node) => node.tagName === "CODE"),
      ).toBe(true),
    );
    expect(context).toHaveBeenCalledTimes(1);
  });

  it("does not auto-load high without confirmation", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const { container } = render(
      <FindingCard
        finding={{ ...finding }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    const card = container.querySelector("[data-finding-card]");
    if (card === null) {
      throw new Error("finding card missing");
    }
    card.setAttribute("open", "");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(context).not.toHaveBeenCalled();
    expect(screen.queryByText("Баранов А. В.")).toBeNull();
  });

  it("does not auto-load credential-secret without confirmation", async () => {
    const context = vi.fn(() =>
      Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")),
    );
    const { container } = render(
      <FindingCard
        finding={{
          ...finding,
          severity: "low",
          kind: "credential-secret",
          excerpt: "Ба…В. [13]",
        }}
        onCopied={noop}
        context={depsOf(apiWith(context))}
      />,
    );
    const card = container.querySelector("[data-finding-card]");
    if (card === null) {
      throw new Error("finding card missing");
    }
    card.setAttribute("open", "");
    fireEvent(card, new Event("toggle", { bubbles: false }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(context).not.toHaveBeenCalled();
  });
});
