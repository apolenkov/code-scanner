// Which environment variables must never be sent to the pi address as its
// bearer key: the credentials of other streams and of the scanner itself.

import type { CustomDetectorSpec } from "@codescan/core";

const SCANNER_ENV = /^(?:AGW_|CODESCAN_|CODE_SCANNER_)/u;

export const isForeignKeyEnv = (
  name: string,
  customDetectors: readonly CustomDetectorSpec[],
): boolean =>
  SCANNER_ENV.test(name) ||
  customDetectors.some((spec) => Object.values(spec.headersEnv ?? {}).includes(name));
