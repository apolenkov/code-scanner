import { describe, expect, it } from "vitest";

import { defaultAgwPing, defaultGateStatus } from "./ui-stream-live.js";

const responding =
  (status: number): typeof fetch =>
  (): Promise<Response> =>
    Promise.resolve(new Response("{}", { status }));

describe("defaultAgwPing", () => {
  it("maps a rejected key to auth", async () => {
    const ping = defaultAgwPing(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      responding(401),
    );
    expect(await ping()).toBe("auth");
  });

  it("maps a network failure to unreachable", async () => {
    const failing = (() =>
      Promise.reject(new Error("offline"))) as typeof fetch;
    const ping = defaultAgwPing(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      failing,
    );
    expect(await ping()).toBe("unreachable");
  });
});

describe("defaultGateStatus", () => {
  const env = { CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8010" };
  const pinned = {
    ...env,
    CODE_SCANNER_PI_GATE_REVISION: "rev-synthetic",
    CODE_SCANNER_PI_GATE_ROUTE: "route-synthetic",
  };

  it("reports a silent gate as down without a URL in the reason", async () => {
    const status = await defaultGateStatus(pinned, () =>
      Promise.resolve({ status: "down" as const }),
    )();
    expect(status.state).toBe("down");
    expect(JSON.stringify(status)).not.toContain("8010");
  });

  it("reports an unpinned gate as unpinned", async () => {
    const status = await defaultGateStatus(env, () =>
      Promise.resolve({ status: "up" as const }),
    )();
    expect(status.state).toBe("unpinned");
  });

  it("reports no address as off", async () => {
    const status = await defaultGateStatus({}, () =>
      Promise.resolve({ status: "down" as const }),
    )();
    expect(status.state).toBe("off");
  });
});
