/** OSS tool stream keys of the dashboard contract. */

import type { OssTool } from "@codescan/core";
import { isOssTool, streamKeyOf } from "@codescan/core";

/** OSS tool stream key (`streamKeyOf` emits `oss:<tool>` for a proper
 * subset — tools joined `+` when several — and bare `oss` for the full
 * set). Derived from the shared tool union so a new tool widens the
 * contract automatically; a third tool would also emit `oss:a+b` keys —
 * the gate below already accepts them, and the compile error on the
 * `streamKey` field flags this type for widening. */
export type OssStreamKey = `oss:${OssTool}`;

/** Narrows a stored stream key to the OSS tool-subset shape — a new
 * OssTool widens the type and this gate together. Membership alone is
 * not enough: streamKeyOf dedupes, sorts and collapses the full set to
 * bare `oss`, so only a key equal to its own canonical form is valid —
 * `oss:fio+fio` and `oss:fio+gitleaks` are corrupt rows, not subsets. */
export const isOssStreamKey = (key: unknown): key is OssStreamKey => {
  if (typeof key !== "string" || !key.startsWith("oss:")) {
    return false;
  }
  const tools = key.slice("oss:".length).split("+");
  return tools.every(isOssTool) && streamKeyOf("oss", tools) === key;
};
