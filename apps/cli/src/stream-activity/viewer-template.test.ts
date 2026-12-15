import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { htmlTemplateCandidates, resolveHtmlTemplatePath } from "../viewer-template.js";

const dirs = createMutableArray<string>();

afterEach(() => {
  dirs.splice(0).forEach((dir) => {
    {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Builds a fake repo layout under tmp: <root>/apps/cli/src (dev) or
 * <root>/apps/cli/dist/apps/cli/src (emitted) module dir, plus whichever
 * template files the test plants. */
const fakeRepo = (
  files: readonly string[],
): { readonly root: string; readonly urlFor: (rel: string) => string } => {
  const root = mkdtempSync(join(tmpdir(), "codescan-viewer-test-"));
  dirs.push(root);
  files.forEach((rel) => {
    {
      const abs = join(root, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, "<html></html>");
    }
  });
  return {
    root,
    urlFor: (rel) => pathToFileURL(join(root, rel)).href,
  };
};

const DEV_MODULE = "apps/cli/src/viewer-template.ts";
const DIST_MODULE = "apps/cli/dist/apps/cli/src/viewer-template.js";
const VIEWER_DIST = "apps/viewer/dist/index.html";
const COPIED_ASSET = "apps/cli/dist/viewer/index.html";

describe("htmlTemplateCandidates", () => {
  it("covers the dev path from a src module", () => {
    const { root, urlFor } = fakeRepo([]);
    expect(htmlTemplateCandidates(urlFor(DEV_MODULE))).toContain(join(root, VIEWER_DIST));
  });

  it("covers the copied asset and the monorepo path from a dist module", () => {
    const { root, urlFor } = fakeRepo([]);
    const candidates = htmlTemplateCandidates(urlFor(DIST_MODULE));
    expect(candidates).toContain(join(root, COPIED_ASSET));
    expect(candidates).toContain(join(root, VIEWER_DIST));
  });
});

describe("resolveHtmlTemplatePath", () => {
  it("resolves the template in the dev layout", () => {
    const { root, urlFor } = fakeRepo([VIEWER_DIST]);
    expect(resolveHtmlTemplatePath(urlFor(DEV_MODULE))).toBe(join(root, VIEWER_DIST));
  });

  it("resolves the copied asset in the emitted layout", () => {
    const { root, urlFor } = fakeRepo([COPIED_ASSET]);
    expect(resolveHtmlTemplatePath(urlFor(DIST_MODULE))).toBe(join(root, COPIED_ASSET));
  });

  it("falls back to the monorepo viewer dist from the emitted layout", () => {
    const { root, urlFor } = fakeRepo([VIEWER_DIST]);
    expect(resolveHtmlTemplatePath(urlFor(DIST_MODULE))).toBe(join(root, VIEWER_DIST));
  });

  it("returns undefined when no candidate exists", () => {
    const { urlFor } = fakeRepo([]);
    expect(resolveHtmlTemplatePath(urlFor(DIST_MODULE))).toBeUndefined();
    expect(resolveHtmlTemplatePath(urlFor(DEV_MODULE))).toBeUndefined();
  });
});
