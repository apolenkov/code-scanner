import type { ScanDeps } from "@codescan/core";
import { createFileCacheStore, createNullCacheStore } from "@codescan/core";

import type { CentralRun } from "../../central/history.js";
import { createStateCell } from "../../scan-command/state-cell.js";

/** One safe, best-effort notice per UI run. */
const createCachePermissionsNotice = (
  central: CentralRun,
  warn?: (line: string) => void,
): (() => void) => {
  const sent = createStateCell(false);
  return () => {
    if (sent.get()) return;
    sent.set(true);
    const text =
      "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.";
    try {
      (warn ?? ((line: string) => process.stderr.write(`${line}\n`)))(text);
    } catch {
      /* Notice sinks must not turn a skipped chmod into a failed scan. */
    }
    try {
      central.recordCachePermissionsWarning();
    } catch {
      /* Capture is best-effort; the store still fences stale owners. */
    }
  };
};

export const createUiCacheDeps = (input: {
  readonly cacheDir: string;
  readonly config: { readonly cacheEnabled: boolean };
  readonly central: CentralRun;
  readonly warn?: (line: string) => void;
}): Pick<ScanDeps, "cache"> => {
  const notice = createCachePermissionsNotice(input.central, input.warn);
  return {
    cache: input.config.cacheEnabled
      ? createFileCacheStore(input.cacheDir, notice)
      : createNullCacheStore(),
  };
};
