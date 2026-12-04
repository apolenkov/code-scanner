# Управление гейтами: пропуск, добивка и автоповтор

## Зачем

- Этап P3 дашборда (design-FINAL, раздел 5): упавший или зависший поток
  нельзя ни пропустить, ни перезапустить без нового скана — оператор
  теряет время и историю прогона.
- Ошибки потоков (таймауты, обрывы сети) требуют ручной добивки даже
  тогда, когда повтор через минуту проходит сам: нужен ограниченный
  автоповтор после основного прохода.
- Пропущенный поток должен переживать рестарт `ui` и обычный resume:
  флаг «пропущено» хранится в истории, а не в памяти процесса.

## Что меняется

- Сервер (ядро, история, CLI): пропуск потока на лету, добивка хвостов
  (retry одного потока, finish-skipped всех пропущенных), автоповтор
  ошибок после основного прохода, поле `gates` в `ProgressDto` и
  `ApiScanDetail`, схема истории v10.
- Клиент (`apps/dashboard`) — НЕ в этой дельте: его пишет параллельный
  исполнитель по зафиксированному контракту (раздел «Контракт» ниже).
- Голый `code-scanner scan` (без RunManager) автоповтор НЕ получает:
  проще и безопаснее держать повтор только под RunManager (`ui`,
  `serve`, resume/add-stream/retry — все идут через него).

## Контракт для клиента (фиксирован)

- `ProgressDto.gates?` и `ApiScanDetail.gates?`:
  `Record<stream, { state: "running"|"ok"|"errors"|"skipped"|"awaiting-finish"|"retrying", errors, pendingFiles, attempt?, maxAttempts?, lastError? }>`;
  одна серверная функция считает его из `files`/`scan_runs`/
  `stream_state_json`/живого трекера (`stalled` клиент считает сам по
  `streamActivity`).
- `POST /api/scans/:id/streams/:stream/skip`,
  `POST /api/scans/:id/streams/:stream/retry`,
  `POST /api/scans/:id/finish-skipped` → `{jobId}` (retry/finish).
  Отказы — существующий `ApiErrorBody`: `404 scan-not-found`,
  `409 not-running` / `scan-already-running` / `stream-not-skippable`,
  `422 invalid-request` (неизвестный поток). `SCAN_SUBROUTES` дополнен.

## Невозможное и границы

- Диспетчер fail-fast (`scan-dispatch.ts`: внутренняя ошибка абортит
  прогон) НЕ меняется: «упавший гейт» — это группы без done-ключа при
  статусе скана `completed`, а не внутренняя ошибка.
- `scan --resume --only` НЕ делаем (YAGNI).
- Новые POST-маршруты идут через общий guard (Host, Origin, токен,
  заголовки мутации); чек-лист безопасности дополнен.
