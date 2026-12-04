# Tasks

- [x] Падающий тест CLI: `--out` — предок цели → ошибка границы (scan-command.test.ts)
- [x] Падающий тест UI: экспорт в `/repo/..` → `invalid-request` (ui-run-manager.test.ts)
- [x] Хелпер `dirsOverlap` в `apps/cli/src/run-report.ts`
- [x] `scan-execute.ts`: двусторонняя проверка до и после `mkdir`
- [x] `ui-run-manager.ts`: `assertExportOutsideTarget` через `dirsOverlap`
- [x] `pnpm --filter @codescan/cli exec vitest run src/scan-command.test.ts src/ui-run-manager.test.ts`
- [x] `pnpm spec:check`
