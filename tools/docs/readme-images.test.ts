// Tests for README image paths, alt text, size and ordering.
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { gifDurationMs } from "./gif-duration.js";

// Demo and architecture images (spec repository-checks): every README image
// carries alt text and stays under 400 KB, and the demo report shows up before
// the quick start,
// so a visitor sees the scanner's output without installing anything.
const ROOT = new URL("../../", import.meta.url);
const MAX_IMAGE_BYTES = 400 * 1000;
const MAX_DURATION_MS = 15_000;
const OVERVIEW = "docs/gif/overview.gif";
const REMOTE = /^https?:\/\//;

// Inline images: ![alt](path), ![alt](<path with spaces>), ![alt](path "title"),
// also with one level of brackets inside the alt text.
const INLINE_IMAGE = /!\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)]*)\)/g;
// Reference images ![alt][label], ![alt][] and ![alt] resolve through
// "[label]: path"; a bare ![alt] without a definition is plain text.
const REFERENCE_IMAGE = /!\[([^\]]*)\](?:\[([^\]]*)\])?(?!\()/g;
const DEFINITION = /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]*)>|(\S+))/gm;
const HTML_IMAGE = /<img\b[^>]*>/gi;

const READMES = [
  {
    file: "README.md",
    quickStart: "## Quick start",
    demoGif: "docs/images/demo-report.gif",
  },
  {
    file: "README.ru.md",
    quickStart: "## Быстрый старт",
    demoGif: "docs/images/demo-report.ru.gif",
  },
] as const;

interface ReadmeImage {
  readonly alt: string;
  readonly path: string;
  readonly offset: number;
}

const destination = (inside: string): string => {
  const trimmed = inside.trim();
  if (!trimmed.startsWith("<")) return trimmed.split(/\s+/)[0] ?? "";
  const end = trimmed.indexOf(">");
  return end === -1 ? "" : trimmed.slice(1, end);
};

const attribute = (tag: string, name: string): string => {
  const match = new RegExp(String.raw`\s${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, "i").exec(
    tag,
  );
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
};

const referenceLabel = (match: RegExpExecArray): string => {
  const explicit = match[2] ?? "";
  return (explicit === "" ? (match[1] ?? "") : explicit).toLowerCase();
};

const imagesOf = (text: string): readonly ReadmeImage[] => {
  const definitions = new Map(
    [...text.matchAll(DEFINITION)].map((match) => [
      (match[1] ?? "").toLowerCase(),
      match[2] ?? match[3] ?? "",
    ]),
  );
  const inline = [...text.matchAll(INLINE_IMAGE)].map((match) => ({
    alt: (match[1] ?? "").trim(),
    path: destination(match[2] ?? ""),
    offset: match.index,
  }));
  const reference = [...text.matchAll(REFERENCE_IMAGE)].flatMap((match) => {
    const label = referenceLabel(match);
    if (match[2] === undefined && !definitions.has(label)) return [];
    return [
      {
        alt: (match[1] ?? "").trim(),
        path: definitions.get(label) ?? "",
        offset: match.index,
      },
    ];
  });
  const html = [...text.matchAll(HTML_IMAGE)].map((match) => ({
    alt: attribute(match[0], "alt").trim(),
    path: attribute(match[0], "src"),
    offset: match.index,
  }));
  return [...inline, ...reference, ...html].sort((left, right) => left.offset - right.offset);
};

describe("imagesOf", () => {
  it.each([
    ['![a](x.png "title")', { alt: "a", path: "x.png" }],
    ["![b](<with space.png>)", { alt: "b", path: "with space.png" }],
    ["![c][ref]\n\n[ref]: y.png", { alt: "c", path: "y.png" }],
    ["![Ref][]\n\n[ref]: <z.png>", { alt: "Ref", path: "z.png" }],
    ['<img src="w.gif">', { alt: "", path: "w.gif" }],
    ["<img alt='d' src=v.gif>", { alt: "d", path: "v.gif" }],
    ["![e]\n\n[e]: u.png", { alt: "e", path: "u.png" }],
    ["![f [g]](t.png)", { alt: "f [g]", path: "t.png" }],
    ['<img data-src="bad.gif" src="s.gif">', { alt: "", path: "s.gif" }],
  ])("finds the image in %s", (markdown, expected) => {
    expect(imagesOf(markdown)).toEqual([expect.objectContaining(expected)]);
  });
});

const loadReadme = async (file: string) => {
  const text = await readFile(new URL(file, ROOT), "utf8");
  return { text, images: imagesOf(text) };
};

describe.each(READMES)("$file images", ({ file, quickStart, demoGif }) => {
  it("give every image a path and alt text", async () => {
    const { images } = await loadReadme(file);
    expect(images.length).toBeGreaterThan(0);
    await images.reduce(async (previous, image) => {
      await previous;
      expect(image.path, `image at offset ${String(image.offset)}`).not.toBe("");
      expect(image.alt, image.path).not.toBe("");
    }, Promise.resolve());
  });

  // Remote images such as the CI badge are not part of the repository size.
  it("keep every local image under 400 KB", async () => {
    const { images } = await loadReadme(file);
    await images
      .filter(({ path }) => !REMOTE.test(path))
      .reduce(async (previous, image) => {
        await previous;
        const { size } = await stat(fileURLToPath(new URL(image.path, ROOT)));
        expect(size, image.path).toBeLessThan(MAX_IMAGE_BYTES);
      }, Promise.resolve());
  });

  it("show the demo report GIF before the quick start", async () => {
    const { text, images } = await loadReadme(file);
    const gif = images.find((image) => image.path === demoGif);
    const quickStartOffset = text.indexOf(quickStart);
    expect(gif).toBeDefined();
    expect(quickStartOffset).toBeGreaterThan(-1);
    expect(gif?.offset ?? Number.POSITIVE_INFINITY).toBeLessThan(quickStartOffset);
  });
});

describe.each(READMES)("$file overview", ({ file, quickStart }) => {
  it("show the overview first, before the quick start, with alt text and bounded duration", async () => {
    const { text, images } = await loadReadme(file);
    expect(images[0]?.path).toBe(OVERVIEW);
    expect(images[0]?.offset ?? Number.POSITIVE_INFINITY).toBeLessThan(text.indexOf(quickStart));
    expect(images[0]?.alt.trim()).not.toBe("");
    const duration = gifDurationMs(await readFile(new URL(OVERVIEW, ROOT)));
    expect(duration).toBeGreaterThan(0);
    expect(duration).toBeLessThanOrEqual(MAX_DURATION_MS);
  });
});

it("keeps the phone overview square and under 150 KB", async () => {
  const bytes = await readFile(new URL(OVERVIEW, ROOT));
  const widthOffset = 6;
  const heightOffset = 8;
  const side = 720;
  const maxBytes = 150_000;
  expect(bytes.readUInt16LE(widthOffset)).toBe(side);
  expect(bytes.readUInt16LE(heightOffset)).toBe(side);
  expect(bytes.length).toBeLessThan(maxBytes);
});
