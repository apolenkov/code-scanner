import { describe, expect, it } from "vitest";

import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiServer } from "../scan-deps/server.js";

const withServer = async (
  includeManager: boolean,
  check: (url: string) => Promise<void>,
): Promise<void> => {
  const fixture = await queueFixture();
  try {
    const server = await createUiServer({
      store: uiReadStoreFrom(fixture.store),
      ...(includeManager ? { runManager: fixture.manager } : {}),
      staticDir: fixture.root,
      homeDir: () => fixture.root,
      port: 0,
    });
    try {
      await check(server.url);
    } finally {
      await server.close();
    }
  } finally {
    await fixture.close();
  }
};

const postJson = (url: string, path: string): Promise<Response> =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-codescan-request": "1",
    },
    body: "{}",
  });

const expectError = async (response: Response, status: number, code: string): Promise<void> => {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
};

describe("queue routes availability and cache headers", () => {
  it("answers run-manager-unavailable without a queue for wrong method and path", async () => {
    await withServer(false, async (url) => {
      await expectError(await postJson(url, "api/queue"), 503, "run-manager-unavailable");
      await expectError(await fetch(`${url}api/queue/a/b`), 503, "run-manager-unavailable");
    });
  });

  it("keeps no-store on 404 and 405 from the queue route with a queue", async () => {
    await withServer(true, async (url) => {
      const wrongMethod = await postJson(url, "api/queue");
      expect(wrongMethod.headers.get("cache-control")).toBe("no-store");
      await expectError(wrongMethod, 405, "method-not-allowed");
      const wrongPath = await fetch(`${url}api/queue/a/b`);
      expect(wrongPath.headers.get("cache-control")).toBe("no-store");
      await expectError(wrongPath, 404, "not-found");
      const snapshot = await fetch(`${url}api/queue`);
      expect(snapshot.status).toBe(200);
      expect(snapshot.headers.get("cache-control")).toBe("no-store");
    });
  });
});
