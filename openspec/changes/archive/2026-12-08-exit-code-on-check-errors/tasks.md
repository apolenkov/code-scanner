## 1. Тесты до правки

- [x] 1.1 `exitCodeFor`: таблица находки × ошибки × `--no-fail` × базовая линия × `--allow-check-errors`; сбой записи базовой линии остается `2` (`pnpm --filter @codescan/cli test`).
- [x] 1.2 CLI на реальном прогоне: коды `0`, `1`, `3`, находки с ошибкой `1`, флаг; строка в stderr без путей.
- [x] 1.3 Остановка сигналом сильнее `3`.
- [x] 1.6 `core`: ошибка чтения в `coverage.errors`, пропуски в `skipped`.
- [x] 1.7 CLI: `--config` с отсутствующим файлом дает `2`; без флага отсутствие файла не ошибка.
- [x] 1.4 Разбор флага и `allowCheckErrors` только из флага (`pnpm --filter @codescan/core test`).
- [x] 1.5 Архив: владелец и группа всех записей `0`, расширенных атрибутов нет (`pnpm test`, `tools/release-archive/release-tarball.test.ts`).

## 2. Реализация

- [x] 2.1 `EXIT_CHECK_ERRORS = 3`, `exitCodeFor` получает вердикты файлов, строка в stderr.
- [x] 2.2 Флаг: `args-parse.ts`, `args.ts` (тип и справка), `scan-config.ts`; комментарии в `main.ts` и `exit-codes.ts`.
- [x] 2.5 `sumCoverage` и проверка отсутствующего `--config`.
- [x] 2.3 `tools/release-archive/release-tarball.ts`: параметры tar и проверка в `verify`.
- [x] 2.4 Версия 0.2.0 в `package.json`, `CLI_VERSION`, версия инструмента в SARIF (`TOOL_VERSION`); версии схемы SARIF и детекторов прежние.

## 3. Приемка

- [x] 3.1 `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`.
- [x] 3.2 Архив 0.2.0: `release-tarball.ts verify` и `tar -tvf`.
- [x] 3.3 Документы: `docs/usage.md`, `docs/en/usage.md`, оба README, `docs/baseline.md`, тексты о базовой линии в `SECURITY.md` и `docs/en/security.md`, `ONBOARDING.md`, `docs/architecture.md`; в `usage.md` сказано, какие пропуски не меняют код; удаленных терминов нет. Архивировать change.
