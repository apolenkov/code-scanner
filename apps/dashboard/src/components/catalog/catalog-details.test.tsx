import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { UrlState } from "../../model/url-state.js";
import { makeDefaultUrlState } from "../../test-utils/fixtures.js";
import { CatalogDetails } from "./catalog-details.js";

const table = (params: Partial<UrlState> = {}) => (
  <CatalogDetails url={{ ...makeDefaultUrlState(), ...params }}>
    <input aria-label="Search Findings" />
  </CatalogDetails>
);

const resets: Partial<UrlState>[] = [
  { severity: "high" },
  { q: "a" },
  { severity: "high", q: "missing" },
  { group: "file" },
  { file: "src/example.ts" },
];

describe("CatalogDetails", () => {
  it.each(resets)("keeps the table open after clearing %o", (params) => {
    const { rerender } = render(table());
    const summary = screen.getByText("All findings (table)");
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    fireEvent.click(summary);
    rerender(table(params));
    const input = screen.getByRole("textbox");
    input.focus();
    rerender(table());
    expect(details?.open).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it("opens a filtered link and respects a manual close across renders", () => {
    const params = { severity: "high" };
    const { rerender } = render(table(params));
    const summary = screen.getByText("All findings (table)");
    const details = summary.closest("details");
    expect(details?.open).toBe(true);
    fireEvent.click(summary);
    rerender(table({ ...params, tq: "example" }));
    expect(details?.open).toBe(false);
    rerender(table());
    rerender(table(params));
    expect(details?.open).toBe(true);
  });
});
