import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCatalogKeys } from "./use-catalog-keys.js";

const testCase1 = (): void => {
  const { setUrl } = setup();
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "k" });
  expect(setUrl).toHaveBeenCalledWith({ group: "kind" }, "push");
};

const testCase2 = (): void => {
  const { setUrl, search } = setup();
  const tree = document.createElement("div");
  tree.setAttribute("role", "tree");
  const item = document.createElement("div");
  item.setAttribute("role", "treeitem");
  item.setAttribute("tabindex", "0");
  tree.append(item);
  document.body.append(tree);

  fireEvent.keyDown(item, { key: "g" });
  fireEvent.keyDown(item, { key: "k" });
  expect(setUrl).not.toHaveBeenCalled();

  fireEvent.keyDown(item, { key: "/" });
  expect(document.activeElement).not.toBe(search);
};

const testCase3 = (): void => {
  const { setUrl } = setup();
  const card = document.createElement("div");
  card.setAttributeNS(null, "data-finding-card", "");
  const summary = document.createElement("summary");
  card.append(summary);
  document.body.append(card);

  fireEvent.keyDown(summary, { key: "g" });
  fireEvent.keyDown(document.body, { key: "k" });
  expect(setUrl).not.toHaveBeenCalled();
};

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
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("useCatalogKeys scope", () => {
  it("groups on g then k outside the tree and cards", testCase1);

  it("groups on G then F with Caps Lock", () => {
    const { setUrl } = setup();
    fireEvent.keyDown(document.body, { key: "G" });
    fireEvent.keyDown(document.body, { key: "F" });
    expect(setUrl).toHaveBeenCalledWith({ group: "file" }, "push");
  });

  it("ignores grouping keys and slash inside the file tree", testCase2);

  it("ignores the g prefix inside a finding card", testCase3);
});
