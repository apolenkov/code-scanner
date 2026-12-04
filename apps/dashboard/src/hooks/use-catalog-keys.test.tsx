import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCatalogKeys } from "./use-catalog-keys.js";

const setup = () => {
  const setUrl = vi.fn();
  const search = document.createElement("input");
  document.body.append(search);
  const searchRef = {
    current: search,
  } as React.RefObject<HTMLInputElement | null>;
  renderHook(() => useCatalogKeys({ drawerOpen: false, setUrl, searchRef }));
  return { setUrl, search };
};

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("useCatalogKeys scope", () => {
  it("groups on g then k outside the tree and cards", () => {
    const { setUrl } = setup();
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "k" });
    expect(setUrl).toHaveBeenCalledWith({ group: "kind" }, "push");
  });

  it("ignores grouping keys and slash inside the file tree", () => {
    const { setUrl, search } = setup();
    const tree = document.createElement("div");
    tree.setAttribute("role", "tree");
    const item = document.createElement("div");
    item.setAttribute("role", "treeitem");
    item.tabIndex = 0;
    tree.append(item);
    document.body.append(tree);

    fireEvent.keyDown(item, { key: "g" });
    fireEvent.keyDown(item, { key: "k" });
    expect(setUrl).not.toHaveBeenCalled();

    fireEvent.keyDown(item, { key: "/" });
    expect(document.activeElement).not.toBe(search);
  });

  it("ignores the g prefix inside a finding card", () => {
    const { setUrl } = setup();
    const card = document.createElement("div");
    card.dataset.findingCard = "";
    const summary = document.createElement("summary");
    summary.dataset.findingSummary = "";
    card.append(summary);
    document.body.append(card);

    fireEvent.keyDown(summary, { key: "g" });
    fireEvent.keyDown(document.body, { key: "k" });
    expect(setUrl).not.toHaveBeenCalled();
  });
});
