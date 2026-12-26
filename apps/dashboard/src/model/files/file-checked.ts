import type { ApiFileRow } from "../../api/types.js";

export const fileChecked = (row: ApiFileRow, selected: readonly string[] = []): boolean => {
  const states = Object.values(row.streams);
  return (
    (row.verdict === "clean" || row.verdict === "flagged") &&
    row.piStatus !== "error" &&
    row.piStatus !== "technical-skip" &&
    states.length > 0 &&
    states.every((state) => state === "checked") &&
    selected.every((name) => row.streams[name] === "checked")
  );
};
