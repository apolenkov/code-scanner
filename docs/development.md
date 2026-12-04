# Разработка

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm format:check && pnpm spec:check && pnpm repo:lint
```

- `docs/architecture.md` — архитектура, слои и потоки, точки расширения.
- `docs/scale-smoke.md` — нагрузочный замер локальных проверок на
  синтетическом корпусе из 5 000 файлов.
- `docs/architecture.md`, раздел «Офлайн-гейт `oss` на корпусе recall» —
  как проверяется полнота локальных проверок на размеченном корпусе.
- `docs/evidence/recall-pi.md` — живой замер полноты Pi на том же корпусе
  (`LIVE_PI_*` и переменная ключа, см. `docs/usage.md`: `pnpm --filter @codescan/e2e recall:live`).
- `docs/evidence/live-canary.md` — протоколы живых прогонов
  (`LIVE=1 pnpm exec vitest run src/live-canary.test.ts` в `packages/e2e`).
- `docs/design/` — утвержденные дизайн-брифы; `docs/research/` —
  исследования. Датированные документы — исторические снимки.
- `docs/superpowers/` — планы и дизайн-записи прошедших батчей; актуальность
  каждого документа указана в его шапке.
- `CONTRIBUTING.md` — гейты, правила кода, процесс изменений.
- `SECURITY.md` — обращение с отчетами и disclosure-политика.
- `.env.example` — переменные окружения потоков (только имена).
