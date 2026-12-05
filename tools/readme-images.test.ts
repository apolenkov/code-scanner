import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Requirement "Изображения демо и архитектуры" (openspec change
// showcase-repository-quality): every README image carries alt text and
// stays under 400 KB, and the demo report shows up before the quick start,
// so a visitor sees the scanner's output without installing anything.
const ROOT = new URL("../", import.meta.url);
const MAX_IMAGE_BYTES = 400 * 1000;
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const DEMO_GIF = "docs/images/demo-report.gif";
const REMOTE = /^https?:\/\//;

const READMES = [
  { file: "README.md", quickStart: "## Quick start" },
  { file: "README.ru.md", quickStart: "## Быстрый старт" },
] as const;

interface ReadmeImage {
  readonly alt: string;
  readonly path: string;
  readonly offset: number;
}

const imagesOf = (text: string): readonly ReadmeImage[] =>
  [...text.matchAll(MARKDOWN_IMAGE)].map((match) => ({
    alt: (match[1] ?? "").trim(),
    path: match[2] ?? "",
    offset: match.index,
  }));

describe.each(READMES)("$file images", ({ file, quickStart }) => {
  const load = async () => {
    const text = await readFile(new URL(file, ROOT), "utf8");
    return { text, images: imagesOf(text) };
  };

  it("give every image alt text", async () => {
    const { images } = await load();
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image.alt, image.path).not.toBe("");
  });

  // Remote images such as the CI badge are not part of the repository size.
  it("keep every local image under 400 KB", async () => {
    const { images } = await load();
    for (const image of images.filter(({ path }) => !REMOTE.test(path))) {
      const { size } = await stat(fileURLToPath(new URL(image.path, ROOT)));
      expect(size, image.path).toBeLessThan(MAX_IMAGE_BYTES);
    }
  });

  it("show the demo report GIF before the quick start", async () => {
    const { text, images } = await load();
    const gif = images.find((image) => image.path === DEMO_GIF);
    const quickStartOffset = text.indexOf(quickStart);
    expect(gif).toBeDefined();
    expect(quickStartOffset).toBeGreaterThan(-1);
    expect(gif?.offset ?? Number.POSITIVE_INFINITY).toBeLessThan(
      quickStartOffset,
    );
  });
});
