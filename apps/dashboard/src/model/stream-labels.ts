/** Human labels for stream ids in dashboard surfaces. */
const STREAM_LABELS: ReadonlyMap<string, string> = new Map([
  ["agw", "Anonymization gateway"],
  ["pi", "Pi"],
]);

export const streamLabel = (stream: string): string => STREAM_LABELS.get(stream) ?? stream;
