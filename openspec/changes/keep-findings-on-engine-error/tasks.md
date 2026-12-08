## 1. Тесты до правки

- [ ] 1.1 `oss`: дедлайн и сбой воркера ФИО сохраняют находку Gitleaks; сбой Gitleaks сохраняет ФИО (`pnpm --filter @codescan/detectors test`).
- [ ] 1.2 `core`: ошибка с находками дает замаскированные находки, вердикт `error` с `findingIds` и кодом сбоя, пустой кэш и повторный вызов детектора; невалидная находка не меняет вердикт (`pnpm --filter @codescan/core test`).
- [ ] 1.3 CLI: файл с секретом и `oss-fio-timeout` дает находку в `findings.json`, диагностику `oss-fio-timeout` в `summary.json`, вердикт `error` этого файла, код выхода 1; находка есть и в `findings.db`.

## 2. Реализация

- [ ] 2.1 `DetectorError.findings` и их нормализация в ядре.
- [ ] 2.2 `scanFile` потока `oss` возвращает находки работавшего движка вместе с ошибкой.
- [ ] 2.3 Версия приложения 0.1.1 в `apps/*/package.json` и `CLI_VERSION`; версия детектора `oss` прежняя.

## 3. Приемка

- [ ] 3.1 `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`.
- [ ] 3.2 Документы: проверить README, ONBOARDING, `docs/architecture.md`, `docs/en/usage.md`; удаленных терминов нет. Архивировать change.
