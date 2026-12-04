import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/** Test setup: Node 26 exposes a global `localStorage` stub that throws
 * without --localstorage-file and shadows jsdom's storage, so tests get an
 * in-memory Storage instead. Only installed when the real one is missing. */

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const storageUsable = (): boolean => {
  try {
    const probe = "__codescan_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
};

if (!storageUsable()) {
  Object.defineProperty(window, "localStorage", {
    value: new MemoryStorage(),
    configurable: true,
  });
}

afterEach(cleanup);
