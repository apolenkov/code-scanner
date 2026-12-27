import { expect, test } from "vitest";

import { browserBuild } from "./browser-build.ts";

test("injects a build label while retaining the browser-only module guard", () => {
  const config = browserBuild([]);
  expect(config.define["import.meta.env.VITE_BUILD_LABEL"]).toMatch(/^"Build /u);
  const guard = config.plugins[0];
  expect(guard?.enforce).toBe("pre");
  expect(guard?.resolveId("react")).toBeNull();
  expect(() => guard?.resolveId("node:fs", "entry.ts")).toThrow(
    "browser bundle imports Node built-in",
  );
  expect(() => guard?.resolveId("fs")).toThrow("from entry");
});
