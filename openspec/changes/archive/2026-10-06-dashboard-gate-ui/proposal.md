# Управление гейтами в деталях скана (клиент)

## Why

Сервер уже отдаёт `gates` в `GET /api/scans/:id` и SSE-прогрессе и умеет
пропускать поток на лету, добивать его хвосты и собирать пропущенные
(ADR 0017). Дашборд этих возможностей не показывает: упавший поток виден
только строкой счётчиков, а оператор не может ни перезапустить его, ни
пропустить зависший без нового скана. Слот под Retry/Skip в панели Tools
до сих пор пуст.

## What Changes

- API-клиент: `skipStream(id, stream)`, `retryStream(id, stream)`,
  `finishSkipped(id)` в `DashboardApi` и `http-api.ts`, валидатор
  ответов в guards, моки в тестах и фикстурах.
- Полоса гейтов в деталях скана: у каждого потока глиф + слово из
  `gates[stream]` (`running`, `ok`, `N errors`, `skipped`,
  `awaiting finish`, `retrying N/M`, при `lastError` — одна фраза
  из `model/error-words.ts` с именем потока как в остальном UI),
  кнопки Retry / Skip / «Finish skipped», отказ сервера —
  `role="alert"` под строкой. Retry — только при `errors` на
  завершённом скане (на `running` сервер отвечает 409), Skip —
  только пока скан `running` с живым локом, а поток `running`
  или `stalled`; Undo нет (на `running` retry/finish отвечают 409,
  поэтому Undo после Skip невозможен). Повторный клик шлёт один
  POST, кнопки никогда не `disabled` (фокус не сбрасывается).
- Честный итог (`model/run-outcome.ts`) учитывает `skipped` /
  `awaiting-finish`: чистый скан с пропущенным потоком —
  «⊘ Completed — <поток> skipped (N files waiting)» без слов
  «with errors»; с ошибками — «Completed with errors».
- Без `gates` (старый сервер) кнопок нет, ничего не ломается.
- Серверный код (`apps/cli`, `packages/*`) не меняется.

## Non-goals

Автоповтор (уже серверный), CLI-флаг `scan --resume --only`,
архивация дельты (её делает координатор). Список истории
(`ApiScanSummary`) не несёт `gates`, поэтому там скан с пропущенным
потоком остаётся «Completed» — серверная доработка отдельной задачей.
