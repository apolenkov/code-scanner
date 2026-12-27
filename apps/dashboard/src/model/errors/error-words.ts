export { type ErrorWords, errorWordsFor } from "@codescan/viewer";

/** True when the code reads on the stream: `<stream>-…` codes, plus the
 * shared `file-*`/`detector-*` families which blame any stream. */
export const errorCodeMatchesStream = (code: string, stream: string): boolean =>
  code.startsWith(`${stream}-`) || code.startsWith("file-") || code.startsWith("detector-");

/** Stream a file error blames: the code's own stream wins over the
 * first error, so one code on two failed streams reads once. */
export const errorStreamOf = (
  streams: Readonly<Record<string, string>>,
  errorCode: string | undefined,
): string => {
  const failed = Object.entries(streams)
    .filter(([, state]) => state === "error")
    .map(([stream]) => stream);
  const matching = failed.find(
    (stream) => errorCode !== undefined && errorCodeMatchesStream(errorCode, stream),
  );
  return matching ?? failed[0] ?? "tool";
};
