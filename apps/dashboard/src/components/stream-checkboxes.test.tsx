import { render, screen } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { StreamOption } from "../api/types.js";
import type { StreamSelection } from "./stream-checkboxes.js";
import { StreamCheckboxes } from "./stream-checkboxes.js";

const OPTIONS: StreamOption[] = [
  {
    id: "agw",
    label: "AGW service",
    kind: "detector",
    preflight: { ok: true },
  },
  { id: "pi", label: "pi agent", kind: "detector", preflight: { ok: true } },
  {
    id: "oss",
    label: "oss rules",
    kind: "detector",
    tools: ["gitleaks", "fio"],
    preflight: { ok: true },
  },
];

const NONE: StreamSelection = { streams: [], ossTools: [] };

const renderBoxes = (value: StreamSelection = NONE) => {
  const onChange = vi.fn();
  render(
    <StreamCheckboxes options={OPTIONS} value={value} onChange={onChange} />,
  );
  return onChange;
};

describe("StreamCheckboxes unavailable tools", () => {
  it("renders a failed tool unchecked and drops it from the emitted selection", () => {
    const options: StreamOption[] = [
      {
        id: "oss",
        label: "oss rules",
        kind: "detector",
        tools: ["gitleaks", "fio"],
        toolPreflight: {
          gitleaks: { ok: false, reason: "not installed" },
          fio: { ok: true },
        },
      },
    ];
    const onChange = vi.fn();
    render(
      <StreamCheckboxes
        options={options}
        value={{ streams: ["oss"], ossTools: ["gitleaks", "fio"] }}
        onChange={onChange}
      />,
    );

    const failed = screen.getByRole("checkbox", { name: "gitleaks" });
    expect(failed.hasAttribute("disabled")).toBe(true);
    expect((failed as HTMLInputElement).checked).toBe(false);

    // Toggling a healthy tool must not carry the unavailable one along:
    // the launch request only checks that the list is non-empty.
    fireEvent.click(screen.getByRole("checkbox", { name: "fio names" }));
    expect(onChange).toHaveBeenCalledWith({ streams: ["oss"], ossTools: [] });
  });
});

describe("StreamCheckboxes touch targets", () => {
  it("gives nested oss tool labels at least 24px of height", () => {
    renderBoxes({ streams: ["oss"], ossTools: [] });
    const label = screen
      .getByRole("checkbox", { name: "gitleaks" })
      .closest("label");
    expect(label?.className).toContain("min-h-6");
  });
});

describe("StreamCheckboxes", () => {
  it("uses the visible native label for each checkbox", () => {
    renderBoxes({ streams: ["oss"], ossTools: [] });
    expect(screen.getByRole("checkbox", { name: "fio names" })).toBeDefined();
    for (const box of screen.getAllByRole("checkbox")) {
      expect(box.hasAttribute("aria-label")).toBe(false);
    }
  });
  it("toggles detector streams", () => {
    const onChange = renderBoxes();
    fireEvent.click(screen.getByRole("checkbox", { name: /AGW service/ }));
    expect(onChange).toHaveBeenCalledWith({
      streams: ["agw"],
      ossTools: [],
    });
  });

  it("keeps oss tools off until the oss stream is on", () => {
    renderBoxes(NONE);
    expect(screen.getByRole("checkbox", { name: "gitleaks" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("checkbox", { name: "fio names" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("selecting oss enables both tools by default", () => {
    const onChange = renderBoxes(NONE);
    fireEvent.click(screen.getByRole("checkbox", { name: /oss rules/ }));
    expect(onChange).toHaveBeenCalledWith({
      streams: ["oss"],
      ossTools: ["gitleaks", "fio"],
    });
  });

  it("selects only OSS tools that passed preflight", () => {
    const onChange = vi.fn();
    render(
      <StreamCheckboxes
        options={[
          {
            ...OPTIONS[2],
            toolPreflight: {
              gitleaks: { ok: false, reason: "preflight-failed" },
              fio: { ok: true },
            },
          } as StreamOption,
        ]}
        value={NONE}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /oss rules/ }));
    expect(onChange).toHaveBeenCalledWith({
      streams: ["oss"],
      ossTools: ["fio"],
    });
    expect(screen.getByRole("checkbox", { name: "gitleaks" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("can narrow oss to a single tool", () => {
    const onChange = renderBoxes({
      streams: ["oss"],
      ossTools: ["gitleaks", "fio"],
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "fio names" }));
    expect(onChange).toHaveBeenCalledWith({
      streams: ["oss"],
      ossTools: ["gitleaks"],
    });
  });

  it("does not expose a deferred judge option", () => {
    renderBoxes();
    expect(screen.queryByText(/judge findings with/i)).toBeNull();
  });

  it("disables a stream whose preflight failed, with the reason", () => {
    const missing = {
      ...OPTIONS[0],
      preflight: { ok: false, reason: "AGW_ENDPOINT unset" },
    } as StreamOption;
    const onChange = vi.fn();
    render(
      <StreamCheckboxes options={[missing]} value={NONE} onChange={onChange} />,
    );
    const box = screen.getByRole("checkbox", { name: /AGW service/ });
    expect(box).toHaveProperty("disabled", true);
    expect(screen.getByText(/AGW_ENDPOINT unset/)).toBeDefined();
  });
});

describe("StreamCheckboxes stream rows", () => {
  it("gives stream labels at least 24px of height", () => {
    renderBoxes();
    const label = screen
      .getByRole("checkbox", { name: /AGW service/ })
      .closest("label");
    expect(label?.className).toContain("min-h-6");
  });
});
