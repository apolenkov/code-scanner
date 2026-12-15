import { UiApiError } from "../add-stream/api.js";
import type { ApiPlannedPaths, UiReadStore } from "../cache-warning/dto.js";

const PLANNED_PATH_LIMIT = 50_000;

/** Read only the frozen inventory; completed file rows omit pending paths. */
export const readPlanned = (
  store: Pick<UiReadStore, "getScan" | "manifest">,
  scanId: string,
): ApiPlannedPaths => {
  if (store.getScan(scanId) === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  const manifest = store.manifest(scanId) ?? [];
  return {
    paths: manifest.slice(0, PLANNED_PATH_LIMIT).map((entry) => entry.path),
    truncated: manifest.length > PLANNED_PATH_LIMIT,
  };
};
