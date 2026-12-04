# Tasks

## 1. Ядро: состояние pi исключённых путей, счётчики и прогресс

- [x] 1.1 Добавить в `packages/core/src/application/scan-orchestrator.test.ts` падающий тест `runScan` с фейковым `pi` в режиме `full` над группой содержимого, бинарной псевдогруппой и символической ссылкой: оба исключённых пути несут `technical-skip`/`file-excluded` и сохраняют причины `binary`/`symlink`, `piCoverage` содержит eligible=1, selected=1, checked=1, notSelected=0, technicalSkipped=0, `coverage.pi` не меняется; убедиться, что тест красный: `pnpm --filter @codescan/core exec vitest run src/application/scan-orchestrator.test.ts`.
- [x] 1.2 Добавить туда же падающий тест режима `triage` (`oss` с `scansSkipped`, `laya`, `pi`): `oss` находит секрет в бинарной псевдогруппе, файл получает вердикт `flagged` и `technical-skip`/`file-excluded` и не входит в `notSelected`; проверить красный результат той же командой.
- [x] 1.3 Добавить падающий тест: при включённом `pi` `onReadPhaseVerdicts` получает символическую ссылку с `technical-skip`/`file-excluded`, совпадающую с `outcome.files`; при выключенном `pi` вердикт уходит в историю без состояния `pi`, а `outcome.files` сохраняет `pi-disabled`; проверить красный результат той же командой.
- [x] 1.4 Закрепить тестом текущий прогресс: при потоке `pi` над текстовым и бинарным файлами итоговый снимок содержит done=2, total=2, pending=0; тест зелёный до изменения: `pnpm --filter @codescan/core exec vitest run src/application/scan-orchestrator.test.ts`.
- [x] 1.5 Перевести в `packages/core/src/application/scan-aggregation.test.ts` псевдогруппу из тестов «pi counters reconcile…» и «a pseudo-group keeps its read-phase reason…» на состояние `technical-skip`/`file-excluded` при прежних ожиданиях (technicalSkipped=1, причина `size` сохраняется); убедиться, что счётчик красный: `pnpm --filter @codescan/core exec vitest run src/application/scan-aggregation.test.ts`.
- [x] 1.6 В `mergeSelections` (`scan-two-phase.ts`) давать неподходящей группе `technical-skip`/`file-excluded` раньше ветки `not-selected` (design D1); тесты 1.1 и 1.2 по состоянию путей зелёные.
- [x] 1.7 В `scan-orchestrator.ts` при включённом `pi` размечать вердикты этапа чтения `technical-skip`/`file-excluded` один раз до `onReadPhaseVerdicts` и использовать тот же массив в итоге прогона; при выключенном `pi` поведение прежнее (design D2); тест 1.3 зелёный.
- [x] 1.8 В `piCoverageOf` (`scan-aggregation.ts`) считать `eligible`, `notSelected` и `technicalSkipped` по одному предикату подходящей группы (design D4); тесты 1.1 и 1.5 зелёные.
- [x] 1.9 В `scan-progress.ts` считать `file-excluded` завершённым решением `pi` наравне с `not-selected` (design D6); тест 1.4 снова зелёный.
- [x] 1.10 Обновить `docs/architecture.md` (раздел отбора `pi` и описание `summary.json`): исключённые на этапе чтения пути получают `technical-skip`/`file-excluded` и не входят в счётчики; проверить `pnpm lang:check`.
- [x] 1.11 Прогнать весь набор ядра: `pnpm --filter @codescan/core test`.

## 2. История: строки отсечённых файлов

- [x] 2.1 Добавить в `packages/history/src/open-history.test.ts` (блок `recordReadVerdicts`) падающий тест: вердикт символической ссылки с `technical-skip`/`file-excluded`, затем тот же путь без состояния `pi` — строка хранит `technical-skip`/`file-excluded`, а вердикт с другим состоянием `pi` его заменяет: `pnpm --filter @codescan/history exec vitest run src/open-history.test.ts`.
- [x] 2.2 В `recordReadFile` (`packages/history/src/file-writes.impl.ts`) брать состояние `pi` из прежней строки, если во входящем вердикте его нет, как в `recordGroup` (design D2); тест 2.1 зелёный, весь набор истории проходит: `pnpm --filter @codescan/history test`.

## 3. Ядро: общая сверка счётчиков pi

- [x] 3.1 Написать падающие тесты `packages/core/src/application/pi-coverage-check.test.ts`: согласованный набор с исключёнными путями (псевдогруппа, `flagged` псевдогруппа, символическая ссылка) принимается; отклоняются расхождение `notSelected`, расхождение `eligible`, путь без состояния `pi`, путь `file-excluded` с причиной отбора или не `technical-skip`, `calls` больше `selected` и `calls`, не равный `usage.piCalls`; убедиться в красном результате: `pnpm --filter @codescan/core exec vitest run src/application/pi-coverage-check.test.ts`.
- [x] 3.2 Реализовать `pi-coverage-check.ts` и экспортировать его из `application/index.ts` (design D3); тесты 3.1 зелёные той же командой.

## 4. CLI: запись отчёта `scan`

- [x] 4.1 Добавить в `apps/cli/src/run-report.test.ts` падающий тест: итог с исключённой бинарной псевдогруппой, `flagged` псевдогруппой и символической ссылкой (`technical-skip`/`file-excluded`) и сводкой по подходящим путям записывает отчёт; прежние тесты «fails closed…» остаются; убедиться в красном результате: `pnpm --filter @codescan/cli exec vitest run src/run-report.test.ts`.
- [x] 4.2 Добавить в `apps/cli/src/scan-command.test.ts` падающий тест на реальной композиции: подменённый `createPiDetector`, обход предпроверки, git-репозиторий с `src/a.ts`, бинарным файлом и символической ссылкой, `streams: ["pi"]`; ожидаются код выхода без находок, `summary.json` с eligible=1, selected=1, checked=1, notSelected=0, technicalSkipped=0, calls=1, исключённые файлы в `findings.json` и строка ссылки в `findings.db` с `technical-skip`/`file-excluded`; до исправления тест падает с `scan: Pi report metadata is inconsistent`: `pnpm --filter @codescan/cli exec vitest run src/scan-command.test.ts`.
- [x] 4.3 Заменить пересчёт в `apps/cli/src/run-report-pi.ts` вызовом общей сверки из ядра, сохранив проверки режима и порога и тексты ошибок; тесты 4.1 и 4.2 зелёные: `pnpm --filter @codescan/cli exec vitest run src/run-report.test.ts src/scan-command.test.ts`.

## 5. CLI: выгрузка отчёта из истории

- [x] 5.1 Добавить в `apps/cli/src/ui-run-manager.test.ts` падающий тест: `manager.start` с `streams: ["pi"]` над репозиторием с исходным, бинарным файлом и символической ссылкой завершается, строки исключённых файлов хранят `technical-skip`/`file-excluded`, `manager.exportReport` проходит; затем дозапуск потока без `pi` сохраняет эти строки, и повторная выгрузка проходит; до исправления выгрузка падает с `export-metadata-invalid`: `pnpm --filter @codescan/cli exec vitest run src/ui-run-manager.test.ts`.
- [x] 5.2 Добавить в `apps/cli/src/ui-export.test.ts` тесты: строки нового вида с исключёнными путями выгружаются (красный до исправления), старая строка символической ссылки без состояния `pi` и псевдогруппа с `pi-not-selected` дают `export-metadata-invalid` (design D5): `pnpm --filter @codescan/cli exec vitest run src/ui-export.test.ts`.
- [x] 5.3 Заменить пересчёт в `savedPi` (`apps/cli/src/ui-export-pi.ts`) вызовом общей сверки, сохранив проверки происхождения, оценок Laya, режима и наличия состояния у строк; тесты 5.1 и 5.2 зелёные, существующие наборы выгрузки и возобновления не падают: `pnpm --filter @codescan/cli exec vitest run src/ui-export.test.ts src/ui-run-manager.test.ts src/ui-resume.test.ts`.

## 6. Просмотрщик

- [x] 6.1 Закрепить тестом в `apps/viewer/src/ui-low-fixes.test.tsx`: покрытие Pi с одним пропуском исключённого бинарного файла (`technical-skip`/`file-excluded`) показывает «The file was excluded from Pi review 1» без «Skip reasons not recorded»: `pnpm --filter @codescan/viewer exec vitest run src/ui-low-fixes.test.tsx`.

## 7. Итоговая проверка и архив

- [x] 7.1 Выполнить корневые проверки и записать коды выхода: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`, `pnpm repo:lint`, `pnpm build`, `pnpm test`, затем полный `pnpm exec knip`.
- [x] 7.2 После `pnpm build` повторить на `demo-db` прогон ядра с фейковыми `agw`/`pi` и проверкой записи отчёта CLI без внешних сервисов: итог принимается, eligible=677, notSelected=0. Передать пользователю для повторного запуска исходную команду `CODE_SCANNER_LAYA_SERVICE_VERSION=0.3.21 node apps/cli/dist/apps/cli/src/cli.js scan ../../demo-db/demo-db`: она требует сервисов AGW и gateway.
- [x] 7.3 Архивировать изменение и проверить актуальные требования: `OPENSPEC_TELEMETRY=0 openspec archive fix-pi-coverage-read-exclusions`, затем `pnpm spec:check`.
