/** Tool chips expose their state to assistive tech as labelled images. */

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToolChips } from "./tool-chips.js";

describe("ToolChips", () => {
  it("names every chip state through role and label", () => {
    render(
      <ToolChips
        streams={{ agw: "error", pi: "checked" }}
        errorCode="agw-auth"
        selected={["agw", "pi", "oss"]}
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Anonymization gateway: couldn't check",
      }),
    ).toBeDefined();
    expect(screen.getByRole("img", { name: "Pi: checked" })).toBeDefined();
    expect(
      screen.getByRole("img", { name: "gitleaks: waiting" }),
    ).toBeDefined();
  });
});
