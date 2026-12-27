import type * as codescanViewer from "@codescan/viewer";
import { groupFindings } from "@codescan/viewer";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UrlState } from "../../model/url-state.js";
import { makeDefaultUrlState, makeFile, makeFinding } from "../../test-utils/fixtures.js";
import { CatalogView } from "./catalog-view.js";

const testCase20 = (): void => {
  const { setUrl } = renderCatalog({ file: "src/hr/payroll.ts" });
  expect(screen.getByText("Keyboard Shortcuts", { selector: "summary" })).toBeDefined();
  ["/", "g n", "g f", "g k", "g d", "g s", "g i"].forEach((key) => {
    expect(screen.getByText(key, { selector: "kbd" })).toBeDefined();
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Enable Character Shortcuts" }));
  fireEvent.keyDown(document.body, { key: "/" });
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "f" });
  expect(setUrl).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(setUrl).toHaveBeenCalledWith({ file: null }, "replace");
  expect(window.localStorage.getItem("codescan:catalog-character-shortcuts")).toBe("false");
};

const testCase21 = (): void => {
  window.localStorage.setItem("codescan:catalog-character-shortcuts", "false");
  const { setUrl } = renderCatalog();
  const toggle = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Enable Character Shortcuts",
  });
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  fireEvent.keyDown(document.body, { key: "f" });
  expect(setUrl).not.toHaveBeenCalled();
};

const testCase22 = (): void => {
  vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  const { setUrl } = renderCatalog();
  fireEvent.click(screen.getByRole("checkbox", { name: "Enable Character Shortcuts" }));
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "f" });
  expect(setUrl).not.toHaveBeenCalled();
};

const testCase23 = (): void => {
  const { setUrl } = renderCatalog();
  const editable = document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  editable.append("editing");
  document.body.append(editable);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.append("dialog action");
  document.body.append(dialog);
  [editable, dialog].forEach((target) => {
    fireEvent.keyDown(target, { key: "g" });
    fireEvent.keyDown(target, { key: "f" });
    fireEvent.keyDown(target, { key: "/" });
  });
  expect(setUrl).not.toHaveBeenCalled();
  editable.remove();
  dialog.remove();
};

const testCase24 = (): void => {
  renderCatalog();
  const search = screen.getByRole("searchbox");
  const disclosure = search.closest("details");
  if (disclosure === null) throw new Error("missing filter disclosure");
  disclosure.removeAttribute("open");
  fireEvent.keyDown(document.body, { key: "/" });
  expect(disclosure.open).toBe(true);
  expect(document.activeElement).toBe(search);
};

const testCase25 = (): void => {
  const Host = () => {
    const [url, setUrl] = useState<UrlState>({
      ...makeDefaultUrlState(),
      group: "file",
    });
    return (
      <CatalogView
        findings={findings}
        files={files}
        url={url}
        setUrl={(patch) => {
          setUrl((state) => ({ ...state, ...patch }));
        }}
      />
    );
  };
  render(<Host />);
  fireEvent.click(screen.getByRole("button", { name: "src/hr/roster.csv" }));
  // The inspector owns `?file=` now: the row stays pressed, no drawer.
  expect(screen.getByRole("button", { name: "src/hr/roster.csv" })).toBeDefined();
  expect(screen.queryByRole("complementary")).toBeNull();
};

const testCase1 = (): void => {
  renderCatalog();
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: /search findings/i }));
};

const testCase2 = (): void => {
  const { setUrl } = renderCatalog();
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "f" });
  expect(setUrl).toHaveBeenCalledWith({ group: "file" }, "push");
};

const testCase3 = (): void => {
  const { setUrl } = renderCatalog();
  const input = screen.getByRole("searchbox", { name: /search findings/i });
  fireEvent.keyDown(input, { key: "g" });
  fireEvent.keyDown(input, { key: "f" });
  expect(setUrl).not.toHaveBeenCalled();
};

const testCase4 = (): void => {
  const { setUrl } = renderCatalog({ group: "file" });
  const rows = screen.getAllByRole("button", {
    name: /src\/hr\/(payroll\.ts|roster\.csv)/,
  });
  expect(rows).toHaveLength(2);
  rows[0]?.focus();
  fireEvent.keyDown(rows[0] as Element, { key: "ArrowDown" });
  expect(document.activeElement).toBe(rows[1]);
  fireEvent.keyDown(rows[1] as Element, { key: "Enter" });
  expect(setUrl).toHaveBeenCalledWith({ file: "src/hr/roster.csv" }, "push");
};

const testCase5 = (): void => {
  const { setUrl } = renderCatalog({ file: "src/hr/payroll.ts" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(setUrl).toHaveBeenCalledWith({ file: null }, "replace");
};

const testCase6 = (): void => {
  const { setUrl } = renderCatalog();
  fireEvent.change(screen.getByRole("combobox", { name: "Sort Findings By" }), {
    target: { value: "source" },
  });
  expect(setUrl).toHaveBeenCalledWith({ sort: "source" }, "push");
};

const testCase7 = (): void => {
  renderCatalog({ group: "none", sort: "file" });
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows[1]?.textContent).toContain("src/hr/payroll.ts");
  expect(rows[2]?.textContent).toContain("src/hr/roster.csv");
};

const testCase8 = (): void => {
  const { setUrl } = renderCatalog();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "ivan" },
  });
  expect(setUrl).toHaveBeenCalledWith({ q: "ivan" }, "replace");
};

const testCase9 = (): void => {
  renderCatalog({ kind: "credential-secret" });
  const table = screen.getByRole("table");
  expect(within(table).getByText("Credential or secret")).toBeDefined();
  expect(within(table).queryByText("Person name")).toBeNull();
};

const testCase10 = (): void => {
  renderCatalog();
  const summary = screen.getByRole("region", { name: "catalog summary" });
  expect(within(summary).getByText("Files Processed")).toBeDefined();
  expect(within(summary).getByText("Incomplete Checks")).toBeDefined();
  expect(
    within(screen.getByRole("combobox", { name: "Kind" })).getByRole("option", {
      name: "Person name",
    }),
  ).toBeDefined();
  expect(screen.getByRole("columnheader", { name: "Masked Excerpt" })).toBeDefined();
};

const testCase11 = (): void => {
  const setUrl = vi.fn();
  render(
    <CatalogView
      findings={findings}
      files={files}
      coverage={{
        oss: { checked: 2, skipped: 2, errors: 1 },
        agw: { checked: 2, skipped: 0, errors: 0 },
      }}
      url={makeDefaultUrlState()}
      setUrl={setUrl}
    />,
  );
  const summary = screen.getByRole("region", { name: "catalog summary" });
  expect(within(summary).getByText("3")).toBeDefined();
};

const testCase12 = (): void => {
  const setUrl = vi.fn();
  render(
    <CatalogView
      findings={findings}
      files={files}
      url={{ ...makeDefaultUrlState(), file: "src/hr/payroll.ts" }}
      setUrl={setUrl}
      excerptMode="not-stored"
    />,
  );

  const table = screen.getByRole("table");
  expect(
    within(table).getByRole("columnheader", {
      name: "Excerpt Not Stored (--reveal)",
    }),
  ).toBeDefined();
  expect(within(table).getAllByText("Not stored").length).toBeGreaterThan(0);
  // Details moved to the inspector: the row offers to open it instead.
  expect(
    within(table).getAllByRole("button", { name: "Open in inspector" }).length,
  ).toBeGreaterThan(0);
  expect(within(table).queryByText("Details", { selector: "summary" })).toBeNull();
};

const testCase13 = (): void => {
  renderCatalog({ group: "file" });
  expect(screen.getAllByText("flagged", { selector: "span" })).toHaveLength(2);
};

const testCase14 = (): void => {
  const spy = vi.mocked(groupFindings);
  spy.mockClear();
  const setUrl = vi.fn();
  const url = makeDefaultUrlState();
  const { rerender } = render(
    <CatalogView findings={findings} files={files} url={url} setUrl={setUrl} />,
  );
  const afterMount = spy.mock.calls.length;
  rerender(<CatalogView findings={findings} files={files} url={url} setUrl={setUrl} />);
  expect(spy.mock.calls).toHaveLength(afterMount);
  rerender(
    <CatalogView
      findings={findings}
      files={files}
      url={{ ...url, kind: "person-name" }}
      setUrl={setUrl}
    />,
  );
  expect(spy.mock.calls.length).toBeGreaterThan(afterMount);
};

const testCase15 = (): void => {
  renderCatalog();
  expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe("2 of 2 findings shown");
  expect(screen.queryByRole("button", { name: "Clear Filters" })).toBeNull();
};

const testCase16 = (): void => {
  const setUrl = vi.fn();
  const multi = makeFinding({
    id: "m1",
    paths: ["src/a.ts", "src/b.ts"],
  });
  render(
    <CatalogView
      findings={[multi]}
      files={[
        makeFile({ path: "src/a.ts", findingIds: ["m1"] }),
        makeFile({ path: "src/b.ts", findingIds: ["m1"] }),
      ]}
      url={{ ...makeDefaultUrlState(), group: "file" }}
      setUrl={setUrl}
    />,
  );
  expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe("1 of 1 finding shown");
  const body = screen.getByRole("button", { name: "src/b.ts" }).closest("tbody");
  if (body === null) throw new Error("missing file group");
  fireEvent.click(within(body).getByRole("button", { name: "Open in inspector" }));
  expect(setUrl).toHaveBeenCalledWith({ file: "src/b.ts" }, "push");
};

const testCase17 = (): void => {
  const { setUrl } = renderCatalog({ q: "no-such-synthetic-text" });
  expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe("0 of 2 findings shown");
  fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
  expect(setUrl).toHaveBeenCalledWith(
    { kind: null, detector: null, severity: null, verdict: null, q: null },
    "replace",
  );
};

const testCase18 = (): void => {
  renderCatalog({ q: "payroll" });
  const status = screen.getByText("1 of 2 findings shown");
  // The scan live region is the single role=status announcer.
  expect(status.getAttribute("role")).toBeNull();
  expect(status.classList.contains("sr-only")).toBe(false);
};

const testCase19 = (): void => {
  renderCatalog({ group: "file" });
  const active = screen.getByRole("button", { name: "File" });
  const inactive = screen.getByRole("button", { name: "Kind" });
  expect(active.classList.contains("border-accent")).toBe(true);
  expect(inactive.classList.contains("border-accent")).toBe(false);
  expect(inactive.classList.contains("border-transparent")).toBe(true);
};

vi.mock("@codescan/viewer", async (importActual) => {
  const actual = await importActual<typeof codescanViewer>();
  return { ...actual, groupFindings: vi.fn(actual.groupFindings) };
});

const findings = [
  makeFinding({ id: "f1", paths: ["src/hr/payroll.ts"], kind: "person-name" }),
  makeFinding({
    id: "f2",
    paths: ["src/hr/roster.csv"],
    kind: "credential-secret",
    severity: "high",
  }),
];

const files = [
  makeFile({ path: "src/hr/payroll.ts", findingIds: ["f1"] }),
  makeFile({ path: "src/hr/roster.csv", findingIds: ["f2"] }),
];

const renderCatalog = (state: Partial<UrlState> = {}) => {
  const setUrl = vi.fn();
  const url: UrlState = { ...makeDefaultUrlState(), ...state };
  render(<CatalogView findings={findings} files={files} url={url} setUrl={setUrl} />);
  return { setUrl, url };
};

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("CatalogView shortcut safeguards", () => {
  it("shows the complete shortcut map and persists disabling character shortcuts", testCase20);

  it("restores disabled shortcuts and clears an unfinished prefix on disable", testCase21);

  it("keeps the catalog usable when storage reads and writes throw", testCase22);

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }])(
    "ignores modified or composing shortcuts: %j",
    (modifier) => {
      const { setUrl } = renderCatalog();
      fireEvent.keyDown(document.body, { key: "g", ...modifier });
      fireEvent.keyDown(document.body, { key: "f" });
      fireEvent.keyDown(document.body, { key: "/", ...modifier });
      expect(setUrl).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(screen.getByRole("searchbox"));
    },
  );

  it("ignores editable descendants and dialog focus", testCase23);

  it("opens collapsed filters before focusing search with /", testCase24);

  it("selects the file for the inspector when switching files", testCase25);
});

describe("CatalogView keyboard", () => {
  it("focuses the search field on /", testCase1);

  it("switches grouping on g + letter", testCase2);

  it("ignores g-sequences typed inside inputs", testCase3);

  it("moves file-row focus with arrows and opens with Enter", testCase4);

  it("closes the drawer on Escape", testCase5);
});

describe("CatalogView filtering", () => {
  it("persists the selected finding sort in the URL state", testCase6);

  it("sorts finding rows by file path from URL state", testCase7);

  it("writes the search query to the URL (replace)", testCase8);

  it("filters rows by kind from the URL", testCase9);

  it("shows catalog totals and marks excerpts as masked", testCase10);

  it("counts skipped and failed stream checks", testCase11);

  it("shows reveal history mode without stored excerpts", testCase12);

  it("groups by file with verdict headers when group=file", testCase13);

  it("does not recompute grouping while the inputs stay the same", testCase14);
});

describe("CatalogView filtered state", () => {
  it("shows the result count and no Clear Filters button when unfiltered", testCase15);

  it("counts a multi-path finding once and opens its chosen file group", testCase16);

  it("shows a count and Clear Filters that resets the filter fields", testCase17);
});

describe("CatalogView minor UI cues", () => {
  it("shows the shown-findings count as visible plain text", testCase18);

  it("marks the active Group By button with an accent underline", testCase19);
});
