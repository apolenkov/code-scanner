import { mutationConfig } from "../../vitest.base.config.ts";

// The suites that decide whether something is a finding and that it is stored masked.
export default mutationConfig([
  "src/oss/fio/fio-rules.test.ts",
  "src/oss/gitleaks-report/*.test.ts",
  "src/oss/gitleaks-run/corp-toml.test.ts",
  "src/oss/oss-detector/oss-findings.test.ts",
  "src/oss/oss-detector/oss.detector*.test.ts",
]);
