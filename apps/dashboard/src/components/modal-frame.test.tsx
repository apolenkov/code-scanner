import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ModalFrame } from "./modal-frame.js";

const Host = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <ModalFrame label="Demo" onClose={() => setOpen(false)}>
          <button type="button">first</button>
          <button type="button">middle</button>
          <button type="button">last</button>
        </ModalFrame>
      )}
    </>
  );
};

describe("ModalFrame", () => {
  it.each([false, true])(
    "tabs through the disclosure summary and only visible controls (open=%s)",
    (open) => {
      render(
        <ModalFrame label="Disclosures" onClose={() => undefined}>
          <button type="button">before</button>
          <details open={open}>
            <summary>Finding details</summary>
            <button type="button">inside</button>
          </details>
          <button type="button">after</button>
        </ModalFrame>,
      );
      const before = screen.getByRole("button", { name: "before" });
      const summary = screen.getByText("Finding details");
      const after = screen.getByRole("button", { name: "after" });
      before.focus();
      fireEvent.keyDown(before, { key: "Tab" });
      expect(document.activeElement).toBe(summary);
      fireEvent.keyDown(summary, { key: "Tab" });
      expect(document.activeElement).toBe(
        open ? screen.getByRole("button", { name: "inside" }) : after,
      );
      after.focus();
      fireEvent.keyDown(after, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(
        open ? screen.getByRole("button", { name: "inside" }) : summary,
      );
    },
  );

  it("keeps long dialog titles complete with inherited word wrapping", () => {
    const title = `Add stream to ${"x".repeat(180)}`;
    render(
      <ModalFrame label="Add stream" onClose={() => undefined}>
        <div>
          <h2>{title}</h2>
          <button type="button">Cancel</button>
        </div>
      </ModalFrame>,
    );

    const dialog = screen.getByRole("dialog", { name: "Add stream" });
    expect(
      screen.getByRole("heading", { level: 2, name: title }).textContent,
    ).toBe(title);
    expect(dialog.classList.contains("wrap-anywhere")).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel" }),
    );
  });

  it.each([
    { source: "first", shiftKey: false, destination: "middle" },
    { source: "middle", shiftKey: false, destination: "last" },
    { source: "last", shiftKey: false, destination: "first" },
    { source: "first", shiftKey: true, destination: "last" },
    { source: "middle", shiftKey: true, destination: "first" },
    { source: "last", shiftKey: true, destination: "middle" },
  ])(
    "explicitly moves Tab from $source to $destination (shift=$shiftKey)",
    ({ source, shiftKey, destination }) => {
      render(<Host />);
      fireEvent.click(screen.getByText("opener"));
      const active = screen.getByText(source);
      active.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      active.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(screen.getByText(destination));
    },
  );

  it.each([
    { shiftKey: false, destination: "first" },
    { shiftKey: true, destination: "last" },
  ])(
    "recovers focus from outside the dialog (shift=$shiftKey)",
    ({ shiftKey, destination }) => {
      render(<Host />);
      const opener = screen.getByText("opener");
      fireEvent.click(opener);
      opener.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      opener.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(screen.getByText(destination));
    },
  );

  it.each([false, true])(
    "cancels Tab when no focusable elements exist (shift=%s)",
    (shiftKey) => {
      render(
        <ModalFrame label="Empty" onClose={() => undefined}>
          <p>No actions</p>
        </ModalFrame>,
      );
      const dialog = screen.getByRole("dialog");
      expect(document.activeElement).toBe(dialog);
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(dialog);
    },
  );

  it.each([
    { shiftKey: true, destination: "last" },
    { shiftKey: false, destination: "first" },
  ])(
    "keeps Tab inside when the dialog frame itself is focused (shift=$shiftKey)",
    ({ shiftKey, destination }) => {
      const { container } = render(<Host />);
      fireEvent.click(screen.getByText("opener"));
      const dialog = screen.getByRole("dialog");
      // A pointer click on the backdrop can focus its tabindex=-1 frame.
      dialog.focus();
      expect(document.activeElement).toBe(dialog);
      expect(container.hasAttribute("inert")).toBe(true);

      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(screen.getByText(destination));
      expect(dialog.contains(document.activeElement)).toBe(true);
    },
  );

  it("makes all background hosts inert and restores them before returning focus", () => {
    const sibling = document.createElement("div");
    const alreadyInert = document.createElement("div");
    alreadyInert.setAttribute("inert", "original");
    document.body.append(sibling, alreadyInert);
    const { container } = render(<Host />);
    const opener = screen.getByText("opener");
    opener.focus();
    fireEvent.click(opener);
    expect(container.hasAttribute("inert")).toBe(true);
    expect(sibling.hasAttribute("inert")).toBe(true);
    const dialog = screen.getByRole("dialog");
    expect(dialog.closest("[inert]")).toBeNull();
    let restoredBeforeFocus = false;
    opener.addEventListener("focus", () => {
      restoredBeforeFocus =
        !container.hasAttribute("inert") && !sibling.hasAttribute("inert");
    });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(restoredBeforeFocus).toBe(true);
    expect(alreadyInert.getAttribute("inert")).toBe("original");
    expect(document.activeElement).toBe(opener);
    sibling.remove();
    alreadyInert.remove();
  });
  it("skips hidden and inert controls when moving Tab", () => {
    render(
      <ModalFrame label="Demo" onClose={() => undefined}>
        <button type="button">first</button>
        <button type="button" hidden>
          hidden
        </button>
        <div inert>
          <button type="button">inert</button>
        </div>
        <button type="button">last</button>
      </ModalFrame>,
    );
    const first = screen.getByText("first");
    first.focus();
    fireEvent.keyDown(first, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByText("last"));
  });

  it("moves focus in, traps Tab, closes on Escape and returns focus", () => {
    render(<Host />);
    const opener = screen.getByText("opener");
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByText("first"));

    screen.getByText("last").focus();
    fireEvent.keyDown(screen.getByText("last"), { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByText("first"));
    fireEvent.keyDown(screen.getByText("first"), {
      key: "Tab",
      shiftKey: true,
    });
    expect(document.activeElement).toBe(screen.getByText("last"));

    // Escape works even when focus has left the dialog.
    opener.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
