import { vi } from "vitest";

/** IntersectionObserver stub for jsdom: captures created observers so a
 * test can trigger an intersection manually. */

export interface FakeObserver extends IntersectionObserver {
  readonly callback: IntersectionObserverCallback;
  readonly observe: ReturnType<typeof vi.fn<(target: Element) => void>>;
  readonly unobserve: ReturnType<typeof vi.fn<(target: Element) => void>>;
  readonly disconnect: ReturnType<typeof vi.fn<() => void>>;
  readonly takeRecords: ReturnType<typeof vi.fn<() => IntersectionObserverEntry[]>>;
  readonly trigger: () => void;
}

const createFakeObserver = (callback: IntersectionObserverCallback): FakeObserver => {
  const observe = vi.fn<(target: Element) => void>();
  const unobserve = vi.fn<(target: Element) => void>();
  const disconnect = vi.fn<() => void>();
  const takeRecords = vi.fn<() => IntersectionObserverEntry[]>(() => []);
  const observer: FakeObserver = {
    callback,
    root: null,
    rootMargin: "0px",
    scrollMargin: "0px",
    thresholds: [0],
    observe,
    unobserve,
    disconnect,
    takeRecords,
    trigger: () => {
      callback([{ isIntersecting: true } as IntersectionObserverEntry], observer);
    },
  };
  return observer;
};

interface MockResult {
  readonly value?: unknown;
}

const resultsOf = (): readonly MockResult[] => {
  const globalObserver: unknown = globalThis.IntersectionObserver;
  if (typeof globalObserver !== "function") {
    return [];
  }
  const mock = (globalObserver as { readonly mock?: { readonly results?: readonly MockResult[] } })
    .mock;
  return mock?.results ?? [];
};

const isFakeObserver = (value: unknown): value is FakeObserver =>
  typeof value === "object" && value !== null && "trigger" in value && "observe" in value;

export const lastIntersectionObserver = (): FakeObserver | null => {
  const last = resultsOf().at(-1);
  return last?.value !== undefined && isFakeObserver(last.value) ? last.value : null;
};

export const observedElements = (): readonly Element[] =>
  resultsOf().flatMap((result) =>
    isFakeObserver(result.value) ? result.value.observe.mock.calls.map(([target]) => target) : [],
  );

export const installIntersectionObserver = (): void => {
  const factory = vi.fn(function createObserver(callback: IntersectionObserverCallback) {
    return createFakeObserver(callback);
  });
  vi.stubGlobal("IntersectionObserver", factory);
};
