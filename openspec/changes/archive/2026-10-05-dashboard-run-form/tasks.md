# Задачи дельты 2026-10-05-dashboard-run-form

## 1. Дельта OpenSpec

- [x] 1.1 Каталог `openspec/changes/2026-10-05-dashboard-run-form/`:
      `proposal.md`, `tasks.md`, `specs/dashboard-history/spec.md` с ADDED
      требованиями (форма с проверкой, `?check=1`, `details.issues`,
      `files`, `tools`, покрытие в истории). Русская проза.
      Проверка `pnpm spec:check`.

## 2. Проверка до старта и preflight

- [x] 2.1 Красный тест `ui-stream-check.test.ts`: недоступные ключи
      дают `preflight.ok=false` без префикса и без значений; fio доступен
      при отсутствующем gitleaks; кэш 30 с. Код `ui-stream-check.ts`,
      маршрут `GET /api/streams?check=1[&target]` под общим guard,
      клиент `http-api.ts` всегда шлёт `check=1`.
- [x] 2.2 Красный тест `ui-target-check.test.ts`: `details.issues`
      с именами переменных и `warn` на каждую issue. Код
      `ui-preflight.ts`, `ui-scan-prepare.ts`, `ui-add-stream-launch.ts`.

## 3. Честная форма

- [x] 3.1 Красные тесты `scan-request.test.ts` (доступность, сплит,
      `will run without`), `new-scan-p2.test.tsx` (disabled с причиной,
      deselected, пресеты, очистка ошибки, issues, нейтральная подпись).
      Код `scan-request.ts`, `form-error.ts`, `stream-checkboxes.tsx`,
      `use-scan-form.ts` (+ `use-stream-defaults/memory/selection/submit`,
      `use-drift-ack.ts`), `new-scan-view.tsx` (+ `new-scan-stream-picker.tsx`).
- [x] 3.2 Память выбора в localStorage и предупреждение после `agw-auth`;
      пресеты «Local only (oss)» и «oss + Pi»; `Re-check`;
      «Checking tools…» с `aria-busy`; фокус на первую ошибку.

## 4. Файловый знаменатель

- [x] 4.1 Красные тесты `scan-progress.test.ts` (файлы в снапшоте),
      `scan-progress-json.test.ts` (round-trip и старые строки),
      `ui-foreign-run.test.ts` (проброс `files`, отсутствие на старых).
      Код `scan-types.ts`, `scan-progress.ts`, `scan-orchestrator.ts`,
      `scan-progress-json.ts`, `ui-dto.ts`, `ui-job.ts`,
      `central-run-progress.ts`, `ui-foreign-run.ts`, типы/гвард
      дашборда, строгий `contract-sync.test.ts`; клиент предпочитает
      `files`, без него — поведение P1.

## 5. Отдельные gitleaks/FIO и честная история

- [x] 5.1 Красные тесты `ui-read.test.ts` (вывод `tools` без новой
      колонки), `tool-chips.test.ts` (свои состояния вместо `via oss`),
      `ui-api.test.ts` (покрытие в сводке), `scan-list.test.tsx`
      (бейдж «Completed with errors»). Код `ui-dto.ts`, `ui-read.ts` +
      `ui-read-tools.ts`, `ui-read-routes.ts`, типы/гвард дашборда,
      `tool-chips.ts`, `tool-chips.tsx`, `file-tree.ts`,
      `file-header.tsx`, `tools-panel.tsx` + `tools-oss-subtools.tsx`,
      `ApiScanSummary.coverage`, `scan-list.tsx` через `resolveRunOutcome`.
- [x] 5.2 Без миграции БД: вывод из `streams.oss` + `errorCode` +
      выбранных инструментов; минимальная миграция не понадобилась.

## 6. Документы и проверки

- [x] 6.1 `SECURITY.md`, `docs/architecture.md`: новый ответ не раскрывает
      секреты, чек-лист «Инварианты безопасности» пройден.
- [x] 6.2 Зелёные `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm lang:check`, `pnpm build`,
      `pnpm test` (команды и коды в отчёте).
