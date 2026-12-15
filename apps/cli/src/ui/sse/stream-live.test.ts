import { describe, expect, it } from "vitest";

import { defaultAgwPing } from "./stream-live.js";

const responding =
  (status: number): typeof fetch =>
  (): Promise<Response> =>
    Promise.resolve(new Response("{}", { status }));

describe("defaultAgwPing", () => {
  caseStep0001();
  caseStep0002();
});

function caseStep0001(): void {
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
}

function caseStep0002(): void {
  it("maps a network failure to unreachable", async () => {
    const failing = (() => Promise.reject(new Error("offline"))) as typeof fetch;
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
}
