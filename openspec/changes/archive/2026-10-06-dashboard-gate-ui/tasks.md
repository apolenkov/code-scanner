# Задачи дельты 2026-10-06-dashboard-gate-ui

## 1. API-клиент

- [x] 1.1 `skipStream`/`retryStream`/`finishSkipped` в `dashboard-api.ts`
      и `http-api.ts` (мутации с `X-Codescan-Request: 1`), валидатор
      ответов в guards — падающие тесты.
- [x] 1.2 `contract-sync.test.ts` сходится с серверным `GateDto`,
      моки в тестах и фикстурах — падающие тесты.

## 2. Итог и полоса гейтов

- [x] 2.1 `model/run-outcome.ts` учитывает `skipped`/`awaiting-finish` —
      падающий тест.
- [x] 2.2 `model/gate-lanes.ts`: слова, глифы, порядок, условия кнопок,
      подпись «Finish skipped» — падающие тесты.
- [x] 2.3 Компонент гейтов: строки по каждому состоянию, клики
      skip/retry/finish-skipped, alert при отказе, Undo 8 с, клавиатура —
      падающие RTL-тесты.
- [x] 2.4 Встраивание в детали скана (живой и завершённый скан),
      итог в шапке — падающие тесты.

## 3. Документы и проверки

- [x] 3.1 Строка про гейты в `docs/architecture.md` (раздел дашборда).
- [ ] 3.2 Корневые `format:check`, `lint`, `typecheck`, `spec:check`,
      `repo:lint`, `build`, `(cd apps/dashboard && pnpm test)`,
      `pnpm test` по одной — выполняет исполнитель; незапущенное
      называется в отчёте.
