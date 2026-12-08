## 1. Тесты до правки

- [ ] 1.1 `core`: непрочитанная группа дает `skipped` в покрытии и прогрессе, находки и ошибки сохраняются, прогресс доходит до `done = total`.
- [ ] 1.2 `cli`: `--fail-on-skip` (таблица с `--no-fail`, `--allow-check-errors`, находками), прогон с двоичным файлом.

## 2. Реализация

- [ ] 2.1 `collectGroupScan` и прогресс.
- [ ] 2.2 Флаг: разбор, справка, конфигурация (только флаг), выбор кода, строка в stderr.

## 3. Приемка

- [ ] 3.1 `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`.
- [ ] 3.2 `docs/usage.md`, `docs/en/usage.md`; архивировать change.
