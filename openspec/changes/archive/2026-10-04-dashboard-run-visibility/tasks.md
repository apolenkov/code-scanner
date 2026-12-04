# Tasks

- [x] Дельта OpenSpec `2026-10-04-dashboard-run-visibility` (этот каталог)
- [x] Падающие тесты `packages/history`: схема v9 и колонка `progress_json`
      (open-history.test.ts), запись и чтение снимка прогресса со строгим
      разбором (open-history.test.ts), обнуление при resume
      (history-v3.test.ts), миграция v8 → v9 на legacy-фикстуре
      (legacy-v8.test.ts), окно апгрейда v7+ (history-reset.test.ts,
      open-history-reset.test.ts)
- [x] Падающие тесты `apps/cli`: активность по тройке счётчиков
      (stream-activity.test.ts), запись снимка из `onProgress`
      (central-history.test.ts), чужой прогон читает `perStream`/
      `streamActivity` и дедуп включает счётчики (ui-foreign-run.test.ts),
      SSE-опрос без `runManager` (ui-sse.test.ts), `activeJob` с
      `streamActivity` (ui-read.test.ts), локальный прогон со
      `streamActivity` (ui-job.test.ts), переносимая схема v9
      (ui-export.test.ts)
- [x] `packages/history`: миграция V9 (`scans.progress_json`), тип
      `ScanProgressRecord` и его строгий разбор, `updateProgress` пишет
      `progress_json`, `reopenScan` обнуляет колонку, окно апгрейда
      «новее v6» в preflight, пины версии в тестах и `docs/architecture.md`
- [x] `apps/cli`: `stream-activity.ts`, `CentralRun.onProgress` пишет
      снимок целиком, `progressForwarder`/`progressDto` с `streamActivity`,
      `historyProgress`/`countersEvent` читают `progress_json`, ключ
      дедупликации с счётчиками и метками, поле `streamActivity` в
      `ProgressDto`
- [x] `apps/dashboard`: `streamActivity` в `ProgressDto` и опциональная
      проверка записи строка → число в `isProgress`, интерфейс живого
      прогона (ETA, «нет движения», «Problem spots», «Tree»)
- [x] ADR 0015 + строка в `docs/adr/README.md`; `docs/architecture.md`:
      v9 и инвариант минимизации снимка прогресса
- [x] Гейты: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm build`, `pnpm test`
