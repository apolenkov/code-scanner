## 1. Тесты до правки

- [x] 1.1 `core`: непрочитанная группа дает `skipped` в покрытии и прогрессе, находки и ошибки сохраняются, `done` прежний.
- [x] 1.2 `cli`: `--fail-on-skip` (таблица с `--no-fail`, `--allow-check-errors`, находками), прогон с двоичным файлом.

## 2. Реализация

- [x] 2.1 `collectGroupScan` и прогресс.
- [x] 2.2 Флаг: разбор, справка, конфигурация (только флаг), выбор кода, строка в stderr.

## 3. Приемка

- [x] 3.1 `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`.
- [x] 3.2 `docs/usage.md`, `docs/en/usage.md`; архивировать change.
