// The one reading of an API path, shared by the security gate and the router:
// a rule tied to a route holds for every path the router maps to that route.

import { UiApiError } from "./api.js";

const MALFORMED_SEGMENT_MESSAGE = "malformed path segment";

const decodeSegment = (segment: string): string => {
  const decoded = ((): string => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new UiApiError("invalid-request", MALFORMED_SEGMENT_MESSAGE);
    }
  })();
  // The path was split before decoding, so an encoded separator would smuggle
  // a slash (or a NUL) into a single segment.
  if (/[/\\\0]/.test(decoded)) {
    throw new UiApiError("invalid-request", MALFORMED_SEGMENT_MESSAGE);
  }
  return decoded;
};

/** Decoded non-empty segments; throws `invalid-request` on a malformed one. */
export const pathSegments = (url: URL): readonly string[] =>
  url.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map(decodeSegment);
