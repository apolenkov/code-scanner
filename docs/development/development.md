# Разработка

Единый локальный гейт кода и тестов:

```bash
pnpm check
```

Он запускает `typecheck`, `lint` (ESLint и проверку дерева папок),
`ls-lint`, `spell`, `format`, `layers`, `unused`, `copies` и `test`. Отдельные шаги:

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm format && pnpm ls-lint && pnpm spell
pnpm spec:check && pnpm repo:lint
```

Перед слиянием обязателен полный локальный набор `pnpm check:full` (Gitleaks
по дереву и истории, commitlint, audit, форматирование, линтер, `ls-lint`, `spell`, типы,
`layers`, `copies`, OpenSpec, `repo:lint`, сборка, smoke CLI, тесты с
покрытием, mutation, ссылки, диаграммы и scale-smoke). Отправка ветки
автоматически запускает статические проверки и `pnpm check:push` (см. `CONTRIBUTING.md`).

- `docs/architecture/architecture.md` — архитектура и потоки данных; слои и точки
  расширения — `docs/architecture/layers-and-extension.md`.
- `docs/development/scale-smoke.md` — нагрузочный замер локальных проверок на
  синтетическом корпусе из 5 000 файлов.
- `docs/development/recall-measurements.md`, раздел «Офлайн-гейт `oss` на корпусе recall» —
  как проверяется полнота локальных проверок на размеченном корпусе.
- `docs/evidence/recall-pi.md` — живой замер полноты Pi на том же корпусе
  (`LIVE_PI_*` и переменная ключа, см. `docs/guides/usage.md`: `pnpm --filter @codescan/e2e recall:live`).
- `docs/development/recall-measurements.md`, раздел «Проверка подключения внешних
  потоков» — живая проверка `agw` и Pi.
- `CONTRIBUTING.md` — гейты, правила кода, процесс изменений.
- `SECURITY.md` — обращение с отчетами и disclosure-политика.
- `.env.example` — переменные окружения потоков (только имена).
