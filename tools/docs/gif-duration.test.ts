import { expect, test } from "vitest";

import { gifDurationMs } from "./gif-duration.js";

// One pixel with a two-entry local palette and a minimal image data block.
const HEADER = "47494638396101000100000000";
const PIXEL = "2c000000000100010080000000ffffff0202440100";
const TRAILER = "3b";
const gif = (...blocks: readonly string[]): Buffer =>
  Buffer.from([HEADER, ...blocks, TRAILER].join(""), "hex");

test("sums delays only for frames and skips local palettes and comment sub-blocks", () => {
  const delay = "21f9040002010000"; // 258 hundredths of a second, little-endian.
  const comment = "21fe022c3b012100"; // Embedded image, trailer and extension markers.
  const shortDelay = "21f9040003000000";
  const duration = gifDurationMs(gif(delay, comment, PIXEL, PIXEL, shortDelay, PIXEL));
  expect(duration).toBe(2610);
});

test("rejects a bad GIF signature", () => {
  expect(() => gifDurationMs(Buffer.from("GIF00a"))).toThrow("invalid GIF header");
});

test("rejects a graphic control block with a bad length", () => {
  expect(() => gifDurationMs(gif("21f90300000000"))).toThrow("invalid GIF delay");
});

test("rejects an unknown marker after an image", () => {
  expect(() => gifDurationMs(gif(PIXEL, "ff"))).toThrow("invalid GIF block");
});
