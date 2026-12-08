## 1. Тесты до правки

- [ ] 1.1 `exitCodeFor`: таблица находки × ошибки × `--no-fail` × базовая линия × `--allow-check-errors`; сбой записи базовой линии остается `2` (`pnpm --filter @codescan/cli test`).
- [ ] 1.2 CLI на реальном прогоне: коды `0`, `1`, `3`, находки с ошибкой `1`, флаг; строка в stderr без путей.
- [ ] 1.3 Остановка сигналом сильнее `3`.
- [ ] 1.6 `core`: ошибка чтения в `coverage.errors`, пропуски в `skipped`.
- [ ] 1.7 CLI: `--config` с отсутствующим файлом дает `2`; без флага отсутствие файла не ошибка.
- [ ] 1.4 Разбор флага и `allowCheckErrors` только из флага (`pnpm --filter @codescan/core test`).
- [ ] 1.5 Архив: владелец и группа всех записей `0`, расширенных атрибутов нет (`pnpm test`, `tools/release-tarball.test.ts`).

## 2. Реализация

- [ ] 2.1 `EXIT_CHECK_ERRORS = 3`, `exitCodeFor` получает вердикты файлов, строка в stderr.
- [ ] 2.2 Флаг: `args-parse.ts`, `args.ts` (тип и справка), `scan-config.ts`; комментарии в `main.ts` и `exit-codes.ts`.
- [ ] 2.5 `sumCoverage` и проверка отсутствующего `--config`.
- [ ] 2.3 `tools/release-tarball.ts`: параметры tar и проверка в `verify`.
- [ ] 2.4 Версия 0.2.0 в `package.json`, `CLI_VERSION`, версия инструмента в SARIF (`TOOL_VERSION`); версии схемы SARIF и детекторов прежние.

## 3. Приемка

- [ ] 3.1 `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`.
- [ ] 3.2 Архив 0.2.0: `release-tarball.ts verify` и `tar -tvf`.
- [ ] 3.3 Документы: `docs/usage.md`, `docs/en/usage.md`, оба README, `docs/baseline.md`, тексты о базовой линии в `SECURITY.md` и `docs/en/security.md`, `ONBOARDING.md`, `docs/architecture.md`; в `usage.md` сказано, какие пропуски не меняют код; удаленных терминов нет. Архивировать change.
