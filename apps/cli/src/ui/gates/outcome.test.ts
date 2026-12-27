import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, it } from "vitest";

it("keeps the success headline in one decision module", () => {
  const root = resolve(import.meta.dirname, "../../../../..");
  const sources = ["apps", "packages"].flatMap((dir) =>
    readdirSync(resolve(root, dir), { recursive: true, encoding: "utf8" })
      .filter(
        (path) =>
          /^[^/]+\/src\/.*\.tsx?$/u.test(path) &&
          !path.includes(".test.") &&
          !path.includes(".fixture."),
      )
      .map((path) => `${dir}/${path}`),
  );
  expect(
    sources.filter((path) => readFileSync(resolve(root, path), "utf8").includes("✓ Completed")),
  ).toEqual(["packages/core/src/application/scan-result/run-outcome.ts"]);
});
