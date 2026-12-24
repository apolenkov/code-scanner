import { vi } from "vitest";

export interface TestClock {
  readonly now: () => number;
  readonly set: (value: number) => void;
  readonly advance: (ms: number) => void;
}

export const testClock = (start: number): TestClock => {
  const current = vi.fn<() => number>();
  current.mockReturnValue(start);
  return {
    now: () => current(),
    set: (value) => {
      current.mockReturnValue(value);
    },
    advance: (ms) => {
      current.mockReturnValue(current() + ms);
    },
  };
};
