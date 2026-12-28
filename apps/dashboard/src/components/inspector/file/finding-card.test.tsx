import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import { ApiError } from "../../../api/http-api/http-api.js";
import type { ContextResponse } from "../../../api/types.js";
import type { ContextSession } from "../../../hooks/catalog/use-finding-context.js";
import type { FindingContextDeps } from "../context/context-part.js";
import { FindingCard } from "./finding-card.js";

const storageSession = (): ContextSession => ({
  get: (key: string) => {
    const raw = window.localStorage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as ContextResponse);
  },
  put: (key: string, value: ContextResponse) => {
    window.localStorage.setItem(key, JSON.stringify(value));
  },
});

const toggleCard = (card: Element, open: boolean): void => {
  if (open) {
    card.setAttribute("open", "");
  } else {
    card.removeAttribute("open");
  }
  fireEvent(card, new Event("toggle", { bubbles: false }));
};

const expectFoundValue = async (): Promise<void> => {
  await waitFor(() => {
    expect(screen.getAllByText("Баранов А. В.").some((node) => node.tagName === "CODE")).toBe(true);
  });
};

const testCase1 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium", excerpt: "Ба…В. [13]" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
      defaultOpen
    />,
  );
  await waitFor(() => {
    expect(screen.getAllByText("Баранов А. В.").some((node) => node.tagName === "CODE")).toBe(true);
  });
  const hits = screen.getAllByText("Баранов А. В.");
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.some((node) => node.tagName === "CODE")).toBe(true);
  expect(hits.some((node) => node.tagName === "MARK")).toBe(true);
};

const testCase2 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("ab123456yz ab876543yz")));
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium", excerpt: "ab…yz [10]" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  await waitFor(() => {
    expect(screen.getByText(/exact value not isolated/)).toBeDefined();
  });
  expect(screen.getByText(/ab…yz/)).toBeDefined();
};

const testCase3 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
  const { container, rerender } = render(
    <FindingCard
      finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
      defaultOpen
    />,
  );
  await expectFoundValue();
  expect(context).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Hide context" }));
  await screen.findByRole("button", { name: "Show in context" });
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
  expect(screen.getByRole("button", { name: "Show in context" })).toBeDefined();
  expect(context).toHaveBeenCalledTimes(1);
  expect(container.querySelector("[data-finding-card]")).toBeDefined();
};

const testCase4 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
  const { container } = render(
    <FindingCard
      finding={{ ...finding, severity: "medium", excerpt: "Ба…В. [13]" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
      defaultOpen
    />,
  );
  await waitFor(() => {
    expect(screen.getAllByText("Баранов А. В.").some((node) => node.tagName === "CODE")).toBe(true);
  });
  expect(screen.getAllByText("Баранов А. В.").length).toBeGreaterThan(0);
  const card = container.querySelector("[data-finding-card]");
  if (card === null) {
    throw new Error("finding card missing");
  }
  card.removeAttribute("open");
  fireEvent(card, new Event("toggle", { bubbles: false }));
  await waitFor(() => {
    expect(screen.queryByText("Баранов А. В.")).toBeNull();
  });
};

const testCase5 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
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
  await waitFor(() => {
    expect(context).toHaveBeenCalledTimes(1);
  });
  await waitFor(() => {
    expect(screen.getAllByText("Баранов А. В.").some((node) => node.tagName === "CODE")).toBe(true);
  });
};

const testCase6 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
  const session = storageSession();
  const { container } = render(
    <FindingCard
      finding={{ ...finding, severity: "low", excerpt: "Ба…В. [13]" }}
      onCopied={noop}
      context={{ ...depsOf(apiWith(context)), session }}
    />,
  );
  const card = container.querySelector("[data-finding-card]");
  if (card === null) {
    throw new Error("finding card missing");
  }
  toggleCard(card, true);
  await waitFor(() => {
    expect(context).toHaveBeenCalledTimes(1);
  });
  await expectFoundValue();
  toggleCard(card, false);
  await waitFor(() => {
    expect(screen.queryByText(/Context loaded/)).toBeNull();
  });
  toggleCard(card, true);
  await expectFoundValue();
  expect(context).toHaveBeenCalledTimes(1);
};

const testCase7 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
  const { container } = render(
    <FindingCard finding={{ ...finding }} onCopied={noop} context={depsOf(apiWith(context))} />,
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
};

const testCase8 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("Contact: Баранов А. В. (platform)")));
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
};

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

const expectOtherPaths = (): void => {
  const technical = screen.getByText("How it was found").closest("details");
  if (technical === null) throw new Error("missing technical details");
  expect(within(technical).getByText("src/a.ts")).toBeDefined();
  expect(within(technical).queryByText("src/b.ts")).toBeNull();
};

const testCase9 = async (): Promise<void> => {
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
  await waitFor(() => {
    expect(screen.getByText("line in b")).toBeDefined();
  });
  expect(context).toHaveBeenCalledWith("s1", "src/b.ts", { line: 12 });
  fireEvent.click(screen.getByRole("button", { name: /Copy path:line/ }));
  await waitFor(() => {
    expect(writeText).toHaveBeenCalledWith("src/b.ts:12");
  });
  expect(onCopied).toHaveBeenCalledWith("Copied");
  expectOtherPaths();
};

const testCase10 = (): void => {
  render(<FindingCard finding={{ ...finding }} onCopied={noop} />);
  expect(screen.getByText(/Во…рь/)).toBeDefined();
  expect(screen.getByText(/12 characters/)).toBeDefined();
};

const testCase11 = (): void => {
  render(<FindingCard finding={{ ...finding, excerpt: "…" }} onCopied={noop} />);
  expect(screen.getByText(/short value, fully hidden/)).toBeDefined();
};

const testCase12 = (): Promise<void> => {
  const onCopied = vi.fn();
  render(<FindingCard finding={{ ...finding }} onCopied={onCopied} />);
  fireEvent.click(screen.getByRole("button", { name: /Copy path:line/ }));
  return vi.waitFor(() => {
    expect(onCopied).toHaveBeenCalled();
  });
};

const testCase13 = (): void => {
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
  (
    [
      [why, found],
      [found, button],
      [button, fix],
      [fix, tech],
    ] as const
  ).forEach(([first, second]) => {
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  expect(button.getAttribute("aria-keyshortcuts")).toBe("c");
  expect(button.getAttribute("aria-controls")).toBe("ctx-abc123");
};

const testCase14 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("live secret line")));
  const api = apiWith(context);
  render(<FindingCard finding={{ ...finding }} onCopied={noop} context={depsOf(api)} />);
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  expect(screen.getByText(/may contain a live secret/)).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  expect(context).not.toHaveBeenCalled();
  expect(screen.queryByText("live secret line")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Show line" }));
  await waitFor(() => {
    expect(screen.getByText("live secret line")).toBeDefined();
  });
  expect(context).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status", { name: "" })).toBeDefined();
  const current = screen.getByText("finding line").closest("li");
  expect(current?.getAttribute("aria-current")).toBe("true");

  fireEvent.click(screen.getByRole("button", { name: "Hide context" }));
  await waitFor(() => {
    expect(screen.queryByText("live secret line")).toBeNull();
  });
};

const testCase15 = (): void => {
  const context = vi.fn(() => Promise.resolve(contextBody("live secret line")));
  render(
    <FindingCard finding={{ ...finding }} onCopied={noop} context={depsOf(apiWith(context))} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Show in context" })).toBeDefined();
  expect(context).not.toHaveBeenCalled();
};

const testCase16 = async (): Promise<void> => {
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
  await waitFor(() => {
    expect(screen.getByText("plain line")).toBeDefined();
  });
  expect(context).toHaveBeenCalledTimes(1);
};

const testCase17 = (): void => {
  const api = apiWith(() => Promise.resolve(contextBody("plain line")));
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium" }}
      onCopied={noop}
      context={depsOf(api, false)}
    />,
  );
  expect(screen.queryByRole("button", { name: "Show in context" })).toBeNull();
  expect(screen.getByText(/Context is off/)).toBeDefined();
};

const testCase18 = async (): Promise<void> => {
  const context = vi.fn(() =>
    Promise.reject(ApiError({ code: "context-refused", message: "refused", status: 422 })),
  );
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  await waitFor(() => {
    expect(screen.getByText(/never displayed here/)).toBeDefined();
  });
  expect(screen.queryByRole("button", { name: /context/i })).toBeNull();
};

const testCase19 = async (): Promise<void> => {
  const busy = vi
    .fn<DashboardApi["context"]>()
    .mockRejectedValueOnce(ApiError({ code: "context-busy", message: "busy", status: 503 }))
    .mockResolvedValueOnce(contextBody("recovered line"));
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium" }}
      onCopied={noop}
      context={depsOf(apiWith(busy))}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => {
    expect(screen.getByText("recovered line")).toBeDefined();
  });
};

const testCase20 = async (): Promise<void> => {
  const missing = vi.fn(() =>
    Promise.reject(ApiError({ code: "not-found", message: "gone", status: 404 })),
  );
  render(
    <FindingCard
      finding={{ ...finding, severity: "medium" }}
      onCopied={noop}
      context={depsOf(apiWith(missing))}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  await waitFor(() => {
    expect(screen.getByText(/not in scan commit a1b2c3d/)).toBeDefined();
  });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
};

const testCase21 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(contextBody("plain line")));
  const { container } = render(
    <FindingCard
      finding={{ ...finding, severity: "medium" }}
      onCopied={noop}
      context={depsOf(apiWith(context))}
      defaultOpen
    />,
  );
  await waitFor(() => {
    expect(screen.getByText("plain line")).toBeDefined();
  });
  const card = container.querySelector("[data-finding-card]");
  expect(card?.hasAttribute("open")).toBe(true);
  card?.removeAttribute("open");
  if (card === null) {
    throw new Error("finding card missing");
  }
  fireEvent(card, new Event("toggle", { bubbles: false }));
  await waitFor(() => {
    expect(screen.queryByText("plain line")).toBeNull();
  });
};

describe("FindingCard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("uses the selected path for context and copy on a deduped finding", testCase9);

  it("shows the masked excerpt with the character count", testCase10);

  it("hides short values without a length", testCase11);

  it("copies path:line without crashing when clipboard is missing", testCase12);

  it("orders Why, Found, context, Do and technical details", testCase13);

  it("asks before showing a high-severity line and keeps it out of the DOM", testCase14);

  it("returns to idle when the confirmation is cancelled", testCase15);

  it("loads directly without confirmation for lower severities", testCase16);

  it("hides the button when context is unavailable", testCase17);

  it("drops the button for refused secret files without showing text", testCase18);

  it("retries only temporarily unavailable context", testCase19);

  it("explains a missing file without a retry", testCase20);

  it("removes context lines from the DOM when the card collapses", testCase21);
});

const renderRefusalCase = () => {
  const pending = Promise.withResolvers<ContextResponse>();
  const context = vi.fn(() => pending.promise);
  const { container } = render(
    <>
      <button type="button">Other task</button>
      <FindingCard
        finding={finding}
        onCopied={noop}
        context={depsOf(apiWith(context))}
        defaultOpen
      />
    </>,
  );
  return { pending, context, container };
};

it.each([false, true])(
  "refusal returns focus only when the disappearing context control holds it (moveAway=%s)",
  async (moveAway) => {
    const { pending, context, container } = renderRefusalCase();
    const show = screen.getByRole("button", { name: "Show in context" });
    show.focus();
    fireEvent.click(show);
    const confirm = screen.getByRole("button", { name: "Show line" });
    confirm.focus();
    fireEvent.click(confirm);
    const reading = await screen.findByRole("button", { name: "Reading…" });
    expect(document.activeElement).toBe(reading);
    const other = screen.getByRole("button", { name: "Other task" });
    if (moveAway) other.focus();

    pending.reject(ApiError({ code: "context-refused", message: "refused", status: 422 }));
    await screen.findByText(/never displayed here/);

    expect(context).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /context/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(document.activeElement).toBe(
      moveAway ? other : container.querySelector("[data-finding-summary]"),
    );
  },
);

describe("FindingCard found value", () => {
  it("shows the unique value in Found after load", testCase1);

  it("keeps the mask when two windows match", testCase2);

  it("keeps auto-loaded context hidden after Hide until re-expand", testCase3);

  it("removes the Found value from the DOM on collapse", testCase4);

  it("auto-loads low on expand without a click", testCase5);

  it("reuses the session window on re-expand without a second request", testCase6);

  it("does not auto-load high without confirmation", testCase7);

  it("does not auto-load credential-secret without confirmation", testCase8);
});
