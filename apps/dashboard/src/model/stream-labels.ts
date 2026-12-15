/** Human labels for stream ids in dashboard surfaces. */
const STREAM_LABELS: Readonly<Record<string, string>> = {
  agw: "Anonymization gateway",
  pi: "Pi",
};

export const streamLabel = (stream: string): string => STREAM_LABELS[stream] ?? stream;
