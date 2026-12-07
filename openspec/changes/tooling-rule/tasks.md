## 1. Контракт

- [x] 1.1 Записать требование и таблицу решений до кода.

## 2. Правки

- [x] 2.1 Убрать `findBrokenLinks`, ключ `--links` и их тесты из `tools/docs-stale-terms.ts`.
- [x] 2.2 Убрать скрипт `docs:audit` и его вызов в pre-push.
- [x] 2.3 `CONTRIBUTING.md`: убрать `docs:audit`, назвать якоря.

## 3. Приемка

- [x] 3.1 `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`, `pnpm repo:lint`, `pnpm docs:links` и тесты `tools` проходят.
- [x] 3.2 Битая ссылка и битый якорь по-прежнему останавливают `pnpm docs:links`.
- [x] 3.3 Документы обновлены: `CONTRIBUTING.md`, `design.md` с таблицей решений.
