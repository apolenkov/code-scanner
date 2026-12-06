import type { PiGate, ScanDeps } from "@codescan/core";
import {
  createFileCacheStore,
  createFilePiGateDecisionStore,
  createNullCacheStore,
} from "@codescan/core";

import type { CentralRun } from "../central/history.js";

/** Both cache stores share one safe, best-effort notice per UI run. */
const createCachePermissionsNotice = (
  central: CentralRun,
  warn?: (line: string) => void,
): (() => void) => {
  const sent = { value: false };
  return () => {
    if (sent.value) return;
    sent.value = true;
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
  readonly built: { readonly piGate?: PiGate };
  readonly central: CentralRun;
  readonly warn?: (line: string) => void;
}): Pick<ScanDeps, "cache" | "piGateDecisions"> => {
  const notice = createCachePermissionsNotice(input.central, input.warn);
  return {
    cache: input.config.cacheEnabled
      ? createFileCacheStore(input.cacheDir, notice)
      : createNullCacheStore(),
    ...(input.built.piGate === undefined
      ? {}
      : {
          piGateDecisions: createFilePiGateDecisionStore(
            input.cacheDir,
            notice,
          ),
        }),
  };
};
