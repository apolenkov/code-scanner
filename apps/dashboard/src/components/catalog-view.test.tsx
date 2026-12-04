import { groupFindings } from "@codescan/viewer";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UrlState } from "../model/url-state.js";
import {
  makeDefaultUrlState,
  makeFile,
  makeFinding,
} from "../test-utils/fixtures.js";
import { CatalogView } from "./catalog-view.js";

vi.mock("@codescan/viewer", async (importActual) => {
  const actual = await importActual<typeof import("@codescan/viewer")>();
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
  render(
    <CatalogView findings={findings} files={files} url={url} setUrl={setUrl} />,
  );
  return { setUrl, url };
};

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("CatalogView shortcut safeguards", () => {
  it("shows the complete shortcut map and persists disabling character shortcuts", () => {
    const { setUrl } = renderCatalog({ file: "src/hr/payroll.ts" });
    expect(
      screen.getByText("Keyboard Shortcuts", { selector: "summary" }),
    ).toBeDefined();
    for (const key of ["/", "g n", "g f", "g k", "g d", "g s", "g i"]) {
      expect(screen.getByText(key, { selector: "kbd" })).toBeDefined();
    }
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Enable Character Shortcuts" }),
    );
    fireEvent.keyDown(document.body, { key: "/" });
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "f" });
    expect(setUrl).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(setUrl).toHaveBeenCalledWith({ file: null }, "replace");
    expect(
      window.localStorage.getItem("codescan:catalog-character-shortcuts"),
    ).toBe("false");
  });

  it("restores disabled shortcuts and clears an unfinished prefix on disable", () => {
    window.localStorage.setItem(
      "codescan:catalog-character-shortcuts",
      "false",
    );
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
  });

  it("keeps the catalog usable when storage reads and writes throw", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const { setUrl } = renderCatalog();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Enable Character Shortcuts" }),
    );
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "f" });
    expect(setUrl).not.toHaveBeenCalled();
  });

  it.each([
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { isComposing: true },
  ])("ignores modified or composing shortcuts: %j", (modifier) => {
    const { setUrl } = renderCatalog();
    fireEvent.keyDown(document.body, { key: "g", ...modifier });
    fireEvent.keyDown(document.body, { key: "f" });
    fireEvent.keyDown(document.body, { key: "/", ...modifier });
    expect(setUrl).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(screen.getByRole("searchbox"));
  });

  it("ignores editable descendants and dialog focus", () => {
    const { setUrl } = renderCatalog();
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.innerHTML = "<span>editing</span>";
    document.body.append(editable);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = "<button>dialog action</button>";
    document.body.append(dialog);
    for (const target of [
      editable.firstElementChild,
      dialog.firstElementChild,
    ]) {
      if (target === null) throw new Error("missing test target");
      fireEvent.keyDown(target, { key: "g" });
      fireEvent.keyDown(target, { key: "f" });
      fireEvent.keyDown(target, { key: "/" });
    }
    expect(setUrl).not.toHaveBeenCalled();
    editable.remove();
    dialog.remove();
  });

  it("opens collapsed filters before focusing search with /", () => {
    renderCatalog();
    const search = screen.getByRole("searchbox");
    const disclosure = search.closest("details");
    if (disclosure === null) throw new Error("missing filter disclosure");
    disclosure.open = false;
    fireEvent.keyDown(document.body, { key: "/" });
    expect(disclosure.open).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it("selects the file for the inspector when switching files", () => {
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
          setUrl={(patch) => setUrl((state) => ({ ...state, ...patch }))}
        />
      );
    };
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "src/hr/roster.csv" }));
    // The inspector owns `?file=` now: the row stays pressed, no drawer.
    expect(
      screen.getByRole("button", { name: "src/hr/roster.csv" }),
    ).toBeDefined();
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

describe("CatalogView keyboard", () => {
  it("focuses the search field on /", () => {
    renderCatalog();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(
      screen.getByRole("searchbox", { name: /search findings/i }),
    );
  });

  it("switches grouping on g + letter", () => {
    const { setUrl } = renderCatalog();
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "f" });
    expect(setUrl).toHaveBeenCalledWith({ group: "file" }, "push");
  });

  it("ignores g-sequences typed inside inputs", () => {
    const { setUrl } = renderCatalog();
    const input = screen.getByRole("searchbox", { name: /search findings/i });
    fireEvent.keyDown(input, { key: "g" });
    fireEvent.keyDown(input, { key: "f" });
    expect(setUrl).not.toHaveBeenCalled();
  });

  it("moves file-row focus with arrows and opens with Enter", () => {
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
  });

  it("closes the drawer on Escape", () => {
    const { setUrl } = renderCatalog({ file: "src/hr/payroll.ts" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(setUrl).toHaveBeenCalledWith({ file: null }, "replace");
  });
});

describe("CatalogView filtering", () => {
  it("persists the selected finding sort in the URL state", () => {
    const { setUrl } = renderCatalog();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Sort Findings By" }),
      {
        target: { value: "source" },
      },
    );
    expect(setUrl).toHaveBeenCalledWith({ sort: "source" }, "push");
  });

  it("sorts finding rows by file path from URL state", () => {
    renderCatalog({ group: "none", sort: "file" });
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]?.textContent).toContain("src/hr/payroll.ts");
    expect(rows[2]?.textContent).toContain("src/hr/roster.csv");
  });

  it("writes the search query to the URL (replace)", () => {
    const { setUrl } = renderCatalog();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "ivan" },
    });
    expect(setUrl).toHaveBeenCalledWith({ q: "ivan" }, "replace");
  });

  it("filters rows by kind from the URL", () => {
    renderCatalog({ kind: "credential-secret" });
    const table = screen.getByRole("table");
    expect(within(table).getByText("Credential or secret")).toBeDefined();
    expect(within(table).queryByText("Person name")).toBeNull();
  });

  it("shows catalog totals and marks excerpts as masked", () => {
    renderCatalog();
    const summary = screen.getByRole("region", { name: "catalog summary" });
    expect(within(summary).getByText("Files Processed")).toBeDefined();
    expect(within(summary).getByText("Incomplete Checks")).toBeDefined();
    expect(
      within(screen.getByRole("combobox", { name: "Kind" })).getByRole(
        "option",
        { name: "Person name" },
      ),
    ).toBeDefined();
    expect(
      screen.getByRole("columnheader", { name: "Masked Excerpt" }),
    ).toBeDefined();
  });

  it("counts skipped and failed stream checks", () => {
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
  });

  it("shows reveal history mode without stored excerpts", () => {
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
      within(table).getAllByRole("button", { name: "Open in inspector" })
        .length,
    ).toBeGreaterThan(0);
    expect(
      within(table).queryByText("Details", { selector: "summary" }),
    ).toBeNull();
  });

  it("groups by file with verdict headers when group=file", () => {
    renderCatalog({ group: "file" });
    expect(screen.getAllByText("flagged", { selector: "span" })).toHaveLength(
      2,
    );
  });

  it("does not recompute grouping while the inputs stay the same", () => {
    const spy = vi.mocked(groupFindings);
    spy.mockClear();
    const setUrl = vi.fn();
    const url = makeDefaultUrlState();
    const { rerender } = render(
      <CatalogView
        findings={findings}
        files={files}
        url={url}
        setUrl={setUrl}
      />,
    );
    const afterMount = spy.mock.calls.length;
    rerender(
      <CatalogView
        findings={findings}
        files={files}
        url={url}
        setUrl={setUrl}
      />,
    );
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
  });
});

describe("CatalogView filtered state", () => {
  it("shows the result count and no Clear Filters button when unfiltered", () => {
    renderCatalog();
    expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe(
      "2 of 2 findings shown",
    );
    expect(screen.queryByRole("button", { name: "Clear Filters" })).toBeNull();
  });

  it("counts a multi-path finding once when grouped by file", () => {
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
        setUrl={vi.fn()}
      />,
    );
    expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe(
      "1 of 1 finding shown",
    );
  });

  it("shows a count and Clear Filters that resets the filter fields", () => {
    const { setUrl } = renderCatalog({ q: "no-such-synthetic-text" });
    expect(screen.getByText(/of \d+ findings? shown/).textContent).toBe(
      "0 of 2 findings shown",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(setUrl).toHaveBeenCalledWith(
      { kind: null, detector: null, severity: null, verdict: null, q: null },
      "replace",
    );
  });
});

describe("CatalogView minor UI cues", () => {
  it("shows the shown-findings count as visible plain text", () => {
    renderCatalog({ q: "payroll" });
    const status = screen.getByText("1 of 2 findings shown");
    // The scan live region is the single role=status announcer.
    expect(status.getAttribute("role")).toBeNull();
    expect(status.classList.contains("sr-only")).toBe(false);
  });

  it("marks the active Group By button with an accent underline", () => {
    renderCatalog({ group: "file" });
    const active = screen.getByRole("button", { name: "File" });
    const inactive = screen.getByRole("button", { name: "Kind" });
    expect(active.classList.contains("border-accent")).toBe(true);
    expect(inactive.classList.contains("border-accent")).toBe(false);
    expect(inactive.classList.contains("border-transparent")).toBe(true);
  });
});
