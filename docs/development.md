# Разработка

Единый локальный гейт кода и тестов:

```bash
pnpm check
```

Он запускает `typecheck`, `lint` (ESLint, `ls-lint` и проверку дерева папок),
`format:check`, `layers`, `unused`, `copies` и `test`. Отдельные шаги:

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm format:check && pnpm spec:check && pnpm repo:lint
```

Перед слиянием обязателен полный локальный набор `pnpm check:full` (Gitleaks
по дереву и истории, commitlint, audit, форматирование и линтер, типы,
`layers`, `copies`, OpenSpec, `repo:lint`, сборка, smoke CLI, тесты с
покрытием, mutation, ссылки, диаграммы и scale-smoke). Отправка ветки
автоматически запускает быстрый `pnpm check:push` (см. `CONTRIBUTING.md`).

- `docs/architecture.md` — архитектура и потоки данных; слои и точки
  расширения — `docs/layers-and-extension.md`.
- `docs/scale-smoke.md` — нагрузочный замер локальных проверок на
  синтетическом корпусе из 5 000 файлов.
- `docs/recall-measurements.md`, раздел «Офлайн-гейт `oss` на корпусе recall» —
  как проверяется полнота локальных проверок на размеченном корпусе.
- `docs/evidence/recall-pi.md` — живой замер полноты Pi на том же корпусе
  (`LIVE_PI_*` и переменная ключа, см. `docs/usage.md`: `pnpm --filter @codescan/e2e recall:live`).
- `docs/evidence/live-canary.md` — протоколы живых прогонов
  (`LIVE=1 pnpm exec vitest run src/live-canary.test.ts` в `packages/e2e`).
- `docs/design/` — утвержденные дизайн-брифы. Датированные документы —
  исторические снимки.
- `CONTRIBUTING.md` — гейты, правила кода, процесс изменений.
- `SECURITY.md` — обращение с отчетами и disclosure-политика.
- `.env.example` — переменные окружения потоков (только имена).
