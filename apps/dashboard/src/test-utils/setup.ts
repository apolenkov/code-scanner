import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

/** Test setup: Node 26 exposes a global `localStorage` stub that throws
 * without --localstorage-file and shadows jsdom's storage, so tests get an
 * in-memory Storage instead. Only installed when the real one is missing. */

type StorageOp =
  | { readonly kind: "set"; readonly key: string; readonly value: string }
  | { readonly kind: "remove"; readonly key: string }
  | { readonly kind: "clear" };

const applyOp = (
  entries: Readonly<Record<string, string>>,
  op: StorageOp,
): Readonly<Record<string, string>> => {
  if (op.kind === "clear") {
    return {};
  }
  if (op.kind === "remove") {
    return Object.fromEntries(Object.entries(entries).filter(([key]) => key !== op.key));
  }
  return { ...entries, [op.key]: op.value };
};

const memoryStorage = (): Storage => {
  const ops = vi.fn<(op: StorageOp) => void>();
  const entries = (): ReadonlyMap<string, string> =>
    new Map(
      Object.entries(
        ops.mock.calls.reduce<Readonly<Record<string, string>>>(
          (state, [op]) => applyOp(state, op),
          {},
        ),
      ),
    );
  return {
    get length(): number {
      return entries().size;
    },
    clear: (): void => {
      ops({ kind: "clear" });
    },
    getItem: (key: string): string | null => entries().get(key) ?? null,
    key: (index: number): string | null => [...entries().keys()][index] ?? null,
    removeItem: (key: string): void => {
      ops({ kind: "remove", key });
    },
    setItem: (key: string, value: string): void => {
      ops({ kind: "set", key, value });
    },
  };
};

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

const installStorage = (): void => {
  if (!storageUsable()) {
    vi.stubGlobal("localStorage", memoryStorage());
  }
};

installStorage();
beforeEach(installStorage);

afterEach(cleanup);
