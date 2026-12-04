import { describe, expect, it } from "vitest";

import { isOssStreamKey } from "./ui-dto.js";

// A stored streamKey is contract-valid only when it equals the canonical
// key streamKeyOf emits for that tool set: `oss:<tool>` for a proper
// subset, bare `oss` for the full set. Anything else is a corrupt history
// row and must not launder into the ApiScanRun contract.
describe("isOssStreamKey", () => {
  it("accepts the canonical single-tool subset keys", () => {
    expect(isOssStreamKey("oss:fio")).toBe(true);
    expect(isOssStreamKey("oss:gitleaks")).toBe(true);
  });

  it("rejects the empty-segment key 'oss:'", () => {
    expect(isOssStreamKey("oss:")).toBe(false);
  });

  it("rejects a duplicated-tool key — streamKeyOf emits 'oss:fio'", () => {
    expect(isOssStreamKey("oss:fio+fio")).toBe(false);
  });

  it("rejects the full tool set — streamKeyOf emits bare 'oss'", () => {
    expect(isOssStreamKey("oss:fio+gitleaks")).toBe(false);
    expect(isOssStreamKey("oss:gitleaks+fio")).toBe(false);
  });

  it("rejects unknown tools, bare ids, and non-strings", () => {
    expect(isOssStreamKey("oss")).toBe(false);
    expect(isOssStreamKey("oss:nmap")).toBe(false);
    expect(isOssStreamKey("oss:fio:nested")).toBe(false);
    expect(isOssStreamKey("agw")).toBe(false);
    expect(isOssStreamKey(42)).toBe(false);
    expect(isOssStreamKey(undefined)).toBe(false);
  });
});
