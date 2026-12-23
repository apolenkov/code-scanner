import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useResource } from "./use-resource.js";

const testCase1 = async (): Promise<void> => {
  const { result, rerender } = renderResource(() => Promise.resolve("old-data"));
  await waitFor(() => {
    expect(result.current.data).toBe("old-data");
  });

  const pending = Promise.withResolvers<string>();
  rerender({ load: () => pending.promise });

  expect(result.current.data).toBeUndefined();
  expect(result.current.error).toBeUndefined();
  expect(result.current.loading).toBe(true);
};

const testCase2 = async (): Promise<void> => {
  const stale = Promise.withResolvers<string>();
  const { result, rerender } = renderResource(() => stale.promise);
  rerender({ load: () => Promise.resolve("fresh") });
  await waitFor(() => {
    expect(result.current.data).toBe("fresh");
  });

  await act(async () => {
    stale.resolve("stale");
    await Promise.resolve();
  });
  expect(result.current.data).toBe("fresh");
};

const renderResource = (initial: () => Promise<string>) =>
  renderHook(({ load }: { readonly load: () => Promise<string> }) => useResource(load), {
    initialProps: { load: initial },
  });

describe("useResource", () => {
  it("hides the settled value while a different resource loads", testCase1);

  it("drops a response that settles after the resource changed", testCase2);
});
