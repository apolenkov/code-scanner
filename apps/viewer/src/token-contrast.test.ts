// Contrast tests for the viewer design tokens.
// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const blocks = css.split("}").map((block) => block.split("{"));
const tokens = (selector: string): Readonly<Record<string, string>> => {
  const body = blocks.find((block) => block.at(-2)?.trim().endsWith(selector))?.at(-1) ?? "";
  const matches = Array.from(body.matchAll(/--([\w-]{1,32}):\s{0,8}(#[0-9a-f]{6})/g), (match) => ({
    name: match[1],
    color: match[2],
  }));
  const valid = matches.filter(
    (match): match is { readonly name: string; readonly color: string } =>
      match.name !== undefined && match.color !== undefined,
  );
  return Object.fromEntries(valid.map(({ name, color }) => [name, color]));
};
const luminance = (hex: string): number => {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return (channels[0] ?? 0) * 0.2126 + (channels[1] ?? 0) * 0.7152 + (channels[2] ?? 0) * 0.0722;
};
const contrast = (foreground: string, background: string): number => {
  const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
};

// Real component pairs: normal/secondary text, Close hover, accent actions,
// medium/low/clean badges and the filled high/flagged badge.
const textPairs = [
  ["ink", "bg"],
  ["ink", "surface"],
  ["ink", "rule"],
  ["ink-2", "bg"],
  ["ink-2", "surface"],
  ["ink-2", "rule"],
  ["accent", "bg"],
  ["accent", "surface"],
  ["on-accent", "accent"],
  ["sev-medium", "bg"],
  ["sev-medium", "surface"],
  ["sev-low", "bg"],
  ["sev-low", "surface"],
  ["ok", "bg"],
  ["ok", "surface"],
  ["bg", "sev-high"],
  ["run", "bg"],
  ["run", "surface"],
] as const;

// Code window pairs: finding lines sit on these fills, so ink needs
// 4.9:1 or better on both themes (finding-FINAL section 2).
const codePairs = [
  ["ink", "code-bg"],
  ["ink", "code-hit"],
] as const;

describe.each([":root", ':root[data-theme="dark"]', ':root:not([data-theme="light"])'])(
  "actual CSS contrast %s",
  (selector) => {
    it.each(textPairs)("%s on %s meets 4.5:1", (foreground, background) => {
      const palette = tokens(selector);
      const fg = palette[foreground];
      const bg = palette[background];
      if (fg === undefined || bg === undefined)
        throw new Error(`Missing actual CSS tokens ${foreground}/${background}`);
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    });
    it.each(codePairs)("%s on %s meets 4.9:1", (foreground, background) => {
      const palette = tokens(selector);
      const fg = palette[foreground];
      const bg = palette[background];
      if (fg === undefined || bg === undefined)
        throw new Error(`Missing actual CSS tokens ${foreground}/${background}`);
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.9);
    });
  },
);
