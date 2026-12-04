# Tasks

- [x] Падающие тесты: `stableStringify` (code-unit порядок), golden версии custom-детектора, `filesAdded` с не-ASCII путями
- [x] `packages/report/src/deterministic-json.ts` → `compareStrings`
- [x] `packages/detectors/src/custom/custom-config.ts` → `compareStrings`/`sortedStrings`
- [x] `packages/core/src/infrastructure/git-drift.adapter.ts` → `compareStrings` (три сортировки)
- [x] Эмпирический fail-first: откат компараторов под `LC_ALL=en_US.UTF-8` → тесты падают; с фиксом — зелёные
- [x] `pnpm --filter @codescan/{report,detectors,core} exec vitest run <файлы>`
- [x] `pnpm spec:check`
