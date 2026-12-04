import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeadlinePicker } from "./deadline-picker.js";

describe("DeadlinePicker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves the preview to tomorrow once the chosen time passes", () => {
    vi.setSystemTime(new Date(2026, 8, 22, 6, 58));
    render(<DeadlinePicker value="07:00" onChange={() => undefined} />);
    expect(screen.getByText(/today 07:00/)).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(screen.getByText(/tomorrow 07:00/)).toBeDefined();
  });

  it("does not keep a timer running without a deadline", () => {
    vi.setSystemTime(new Date(2026, 8, 22, 6, 58));
    render(<DeadlinePicker value={null} onChange={() => undefined} />);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops the minute timer when the deadline is cleared or the picker unmounts", () => {
    vi.setSystemTime(new Date(2026, 8, 22, 6, 58));
    const onChange = () => undefined;
    const { rerender, unmount } = render(
      <DeadlinePicker value="07:00" onChange={onChange} />,
    );
    expect(vi.getTimerCount()).toBe(1);
    rerender(<DeadlinePicker value={null} onChange={onChange} />);
    expect(vi.getTimerCount()).toBe(0);
    rerender(<DeadlinePicker value="07:00" onChange={onChange} />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
