import { vi } from "vitest";

/** IntersectionObserver stub for jsdom: captures the latest instance so a
 * test can trigger an intersection manually. */

export class FakeIntersectionObserver implements IntersectionObserver {
  private static lastInstance: FakeIntersectionObserver | null = null;
  private readonly observed = new Set<Element>();
  readonly callback: IntersectionObserverCallback;
  readonly root = null;
  readonly rootMargin = "0px";
  readonly scrollMargin = "0px";
  readonly thresholds = [0];

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.lastInstance = this;
  }

  static get last(): FakeIntersectionObserver | null {
    return FakeIntersectionObserver.lastInstance;
  }

  static reset(): void {
    FakeIntersectionObserver.lastInstance = null;
  }

  observe(target: Element): void {
    this.observed.add(target);
  }

  unobserve(target: Element): void {
    this.observed.delete(target);
  }

  disconnect(): void {
    this.observed.clear();
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(): void {
    this.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      this,
    );
  }
}

export const installIntersectionObserver = (): void => {
  FakeIntersectionObserver.reset();
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
};
