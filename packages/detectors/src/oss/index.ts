// Public surface of the oss stream: the detector factory plus the pieces
// the composition root wires. Adapter internals (corp-toml, fio-rules,
// fio-pool, gitleaks-*) are reached by direct file imports in tests and
// stay out of the package barrel — stream isolation keeps helper
// namespaces from leaking into other detectors' scope (CS-AUD-38).
export { defaultWorkerCount } from "./fio-pool.js";
// The one temp-dir helper the CLI needs: sync cleanup on a forced exit.
export {
  markLiveTempDir,
  removeLiveTempDirsSync,
} from "./gitleaks-tmp-sweep.js";
export * from "./oss.detector.js";
export type { OssTool } from "./oss-tools.js";
