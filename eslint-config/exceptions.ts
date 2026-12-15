// The only places where a rule is switched off; each block says why the code cannot satisfy it.
import type { Linter } from "eslint";

export const exceptionConfig: Linter.Config[] = [
  {
    files: [
      "packages/e2e/src/recall/recall-metrics/recall-zip.ts",
      "packages/e2e/src/recall/recall-compare-parse/recall-match.ts",
      "packages/e2e/src/recall/recall-compare-parse/recall-corpus.ts",
      "packages/e2e/src/recall/recall-metrics/recall-render.ts",
    ],
    // Exception (functional/immutable-data): recall corpus helpers accumulate offsets, greedy
    // match results, text lines/labels/planted values and filler lines in one linear pass; the
    // old immutable copies were quadratic (recall-zip: growth 14.19x for 4x N; new 4.39x;
    // see B2 table in /tmp/night/csfix-report.md).
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: [
      // cache.adapter.ts: mutable memory/dirty caches; immutable copy per get/set is quadratic
      // (B2 table: 20 000 get+set 161 ms origin/main vs 26 406 ms before fix).
      "packages/core/src/infrastructure/cache-disk/cache.adapter.ts",
      // cache-disk.ts: warnOnce distinct-message set; same local cache accumulator class.
      "packages/core/src/infrastructure/cache-disk/cache-disk.ts",
      // scan-read.ts: streaming read buckets; immutable copy per file is quadratic
      // (B2 table: readEntries 20 000 25 ms vs 10 387 ms before fix).
      "packages/core/src/application/scan-progress/scan-read.ts",
      // baseline.ts: ledger spends accepted keys per finding; immutable copy per spend is
      // quadratic (B2 table: suppressedFindings 20 000 16 ms vs 20 156 ms before fix).
      "packages/core/src/domain/baseline/baseline.ts",
      // semaphore.ts: mutable waiter queue with head cursor; copying the queue per waiter is
      // quadratic (review core.md F1: semaphore 8 000 4 ms vs 43 ms before fix).
      "packages/core/src/application/scan-stream-control/semaphore.ts",
      // git-drift.adapter.ts: parsed status sets/skipNext accumulator; copying sets per record
      // is quadratic (review core.md F1: worktreeStatus 20 000 12 ms vs 5 098 ms before fix).
      "packages/core/src/infrastructure/git-discovery/git-drift.adapter.ts",
      // fusion.service.ts: overlap cluster accumulator; copying starts per cluster is quadratic
      // (review core.md F1: fuseFindings 20 000 in one file 3 ms vs 259 ms before fix).
      "packages/core/src/application/fusion.service.ts",
      // scan-progress.ts: streaming progress counters/groupStatuses/piDecided; immutable copy
      // per group is quadratic (review B2/core.md F1).
      "packages/core/src/application/scan-progress/scan-progress.ts",
      // scan-dispatch.ts: completed scanResults map filled as units settle; immutable copy per
      // unit is quadratic (review B2/core.md F1).
      "packages/core/src/application/safe-diagnostic/scan-dispatch.ts",
      // cache-deferred.ts: held deferred writes map; immutable copy per set is quadratic
      // (review B2/core.md F1).
      "packages/core/src/application/cache-deferred/cache-deferred.ts",
      // scan-pack-plan.ts: pack plan units/unit arrays; immutable copy per group is quadratic
      // (review B2/core.md F1).
      "packages/core/src/application/scan-pack/scan-pack-plan.ts",
      // scan-pack-prescan.ts: async per-pack prescanned map/members accumulation (base putOutcome
      // mutated the map); copying per outcome/member is quadratic (review B2).
      "packages/core/src/application/scan-pack/scan-pack-prescan.ts",
      // scan-retry.ts: retried group results fill one scans array copy; immutable copy per group
      // is quadratic (review B2/core.md F1).
      "packages/core/src/application/scan-progress/scan-retry.ts",
      // read-capped.ts: streaming chunk accumulator; copying chunks per chunk is quadratic
      // (same class as review M1/http-body; base used local array push).
      "packages/core/src/infrastructure/git-discovery/read-capped.ts",
      // custom-specs.ts: local seen Set during ordered config validation; preserves first-error
      // order (base mutated Set; bounded config list).
      "packages/core/src/infrastructure/config-file/custom-specs.ts",
      // sha256.ts: fixed 64-word SHA-256 message schedule local array (base used the same local
      // accumulator; immutable reduce copied it on every round).
      "packages/core/src/domain/sha256.ts",
    ],
    // Exception (functional/immutable-data): these are the core zone's streaming/cache/semaphore
    // accumulators and small bounded local sets; each has a nearby reason and benchmark link.
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: [
      // http-body.ts: streaming body chunks array; copying chunks per chunk is quadratic
      // (review M1/D5: 60 000 chunks 41 ms base vs 6 372 ms head; fixed test ~80-90 ms).
      "packages/detectors/src/shared/http-body.ts",
      // gitleaks-stage.adapter.ts: pool worker result accumulator; copying the strip result per
      // file is quadratic (review D1: stage 20 000 files 6 026 -> 14 154 ms; event loop pause
      // 30 -> 6 166 ms before fix).
      "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.ts",
      // gitleaks-stage-memo.ts: per-run promise memo Map.set (I6/D2: EventEmitter warning and
      // O(n) get; origin/main used two Maps).
      "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage-memo.ts",
      // gitleaks-tmp-sweep.ts: process-wide live temp dir registry Set (D2: same EventEmitter
      // listener-per-key pattern; mark/unmark/remove semantics preserved).
      "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks-tmp-sweep.ts",
      // offsets-of.ts: cursor iterator "from" for linear literal search (I8: regex failed on
      // needles >= ~33k; mutation is the cursor state).
      "packages/detectors/src/shared/offsets-of.ts",
      // excerpt-verify.ts: sequential consumed Map/Set reservation per entity (I8 + B2; origin/main
      // mutated consumed; copying Map/Set per entity was quadratic).
      "packages/detectors/src/custom/excerpt-verify/excerpt-verify.ts",
      // agw-batch.ts: result/classification Maps and packable array (review D6/M2 and B2:
      // copying Maps per file/input is quadratic).
      "packages/detectors/src/agw/agw-batch/agw-batch.ts",
      // agw-pack.ts: pack parts/members/sealed arrays, byMember Map and rescan Set (B2:
      // copying arrays/Map/Set per item is quadratic).
      "packages/detectors/src/agw/agw-batch/agw-pack.ts",
      // agw-chunking.ts: chunks array and chunk step cursor (B2: copying chunks per chunk is
      // quadratic).
      "packages/detectors/src/agw/agw-batch/agw-chunking.ts",
      // agw.detector.ts: findings array accumulated across sequential chunks (B2: copying
      // findings per chunk is quadratic; origin/main pushed into one array).
      "packages/detectors/src/agw/agw-transport/agw.detector.ts",
      // pi-batch-pack.ts: greedy pack groups/current/sum accumulator (B2: copying per estimate
      // is quadratic).
      "packages/detectors/src/pi/pi-batch/pi-batch-pack.ts",
      // pi-batch-state.ts: result slots array updated in place per member (B2: copying all
      // slots per member is quadratic; origin/main mutated slots).
      "packages/detectors/src/pi/pi-batch/pi-batch-state.ts",
      // pi-windows.ts: packed windows/open lines accumulator (B2: copying windows/lines per
      // line is quadratic).
      "packages/detectors/src/pi/pi-domain-hint/pi-windows.ts",
      // pi-scan-file.ts: findings/diagnostics/usage/stopped window accumulator (B2: copying
      // per window is quadratic).
      "packages/detectors/src/pi/pi-domain-hint/pi-scan-file.ts",
      // child-run-machine.ts: stdout/stderr chunks arrays (B2: copying arrays per data event is
      // quadratic on large child output).
      "packages/detectors/src/shared/child-run-machine.ts",
    ],
    // Exception (functional/immutable-data): detector stream/batch/pack accumulators; each has
    // a nearby reason and benchmark link to review.md/B2 table.
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: ["apps/cli/src/ui/lifecycle/manifest.ts"],
    // Exception (functional/immutable-data): seen-path Set during ordered manifest validation;
    // Map.groupBy allocated 50k buckets and measured 49 ms vs 29 ms origin/main on 50 000 paths
    // (1.69x > 1.5x target); local mutable Set matches origin/main's linear duplicate pass
    // (see B2 table in /tmp/night/csfix-report.md).
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: [
      "tools/cli-smoke.ts",
      "tools/core-agw/core-agw-boundary.test.ts",
      "tools/core-agw/demo-git.ts",
      "tools/docs-diagrams/internal-ids.test.ts",
      "tools/lang-check.ts",
      "tools/release-archive/release-process.ts",
      "tools/release-archive/release-tarball.ts",
      "tools/release-archive/stop-list.test.ts",
    ],
    // Exception (sonarjs/no-os-command-from-path): git, tar and pnpm are the operator's own tools,
    // found through PATH and started without a shell with fixed arguments.
    rules: { "sonarjs/no-os-command-from-path": "off" },
  },
  {
    files: ["tools/demo.ts", "tools/vitest-global-setup.ts", "tools/vitest-no-external-network.ts"],
    // Exception (functional/immutable-data): the exit code, the sandbox HOME and TMPDIR and the
    // network guard exist only as writes to process and globalThis.
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: ["tools/vitest-global-setup.ts", "tools/structure-check/vitest-global-setup.test.ts"],
    // Exception (sonarjs/publicly-writable-directories): TMPDIR is pointed at a private 0700
    // directory, restored and asserted here; no file is made in a shared directory.
    rules: { "sonarjs/publicly-writable-directories": "off" },
  },
  {
    files: ["apps/dashboard/src/model/file-adapter/file-tree-build.ts"],
    // Exception (functional/immutable-data): the tree build accumulates child maps and leaf
    // entries across all files; an immutable Map.groupBy prototype measured 51 ms vs 28-34 ms
    // for origin/main on 20 000 flat files (1.8x), while this mutable local builder stays
    // within the 1.5x target (see B2 table in /tmp/night/csfix-report.md).
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: ["tools/release-archive/release-tarball.test.ts"],
    // Exception (@typescript-eslint/only-throw-error): the test covers how a thrown non-Error is
    // reported, so it has to throw one.
    rules: { "@typescript-eslint/only-throw-error": "off" },
  },
];
