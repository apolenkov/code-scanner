# Дашборд: компоненты и API-контракт

Разделы 4 и 5 [принятого дизайна](dashboard.md); номера «§» сохранены.

## 4. Компонентная карта

### Переиспользуем из `@codescan/viewer` (через barrel `index.ts`)

| Компонент / модуль              | Как используем                   | Что обобщить                                                                                                                                                                                               |
| ------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.ts`                      | фильтры, группировка, `distinct` | `GroupBy` += `"file"`; `FindingFilter` += `verdict`, `q`; `groupFindings` по файлу — через `paths` × `files`; `loadReport` заменяется источником данных (`ReportData` из API, не `window.__SCAN_REPORT__`) |
| `FindingsTable`                 | таблица находок с группами       | проп `renderGroupHeader` (для file-групп — verdict + счётчик), колонку `id` скрывать по пропу                                                                                                              |
| `FilesTable`                    | режим `group=file` и drawer      | проп `onSelect` уже есть; добавить `detectors` колонку из findings                                                                                                                                         |
| `FilterBar`, `FilterSelect`     | панель фильтров                  | без изменений; значения приходят из URL                                                                                                                                                                    |
| `GroupBySelect`                 | заменить на segmented control    | один список опций из `model.ts`; select оставить viewer'у                                                                                                                                                  |
| `SeverityBadge`, `VerdictBadge` | бейджи                           | палитра — из CSS-переменных вместо `bg-red-950…`; viewer получит тот же токен-набор                                                                                                                        |
| `FileDetail` (внутри app.tsx)   | drawer                           | вынести в `file-drawer.tsx` и экспортировать из barrel; сейчас не экспортируется                                                                                                                           |

Экспорт viewer расширить: `FindingsTable`, `FilesTable`, `FilterBar`,
`FilterSelect`, `SeverityBadge`, `VerdictBadge`, `FileDrawer`. Глубокие
импорты `@codescan/viewer/src/*` запрещены ESLint — только barrel.

### Новые компоненты (`apps/dashboard/src/`)

- **`NightScale`** (ProgressBar) — props: `done, total, startedAt,
deadlineAt?, stoppedAt?, status, segments?: [{from,to,done}]`; без
  состояния; `role="progressbar"` + `aria-valuenow`; текст-подпись дублирует
  всё, что закодировано цветом.
- **`StreamCheckboxes`** — параметры: `available: StreamOption[]` (id, label,
  дочерние пункты для подинструментов OSS, результат предварительной проверки),
  `value: string[]`, `onChange`; состояние — в
  родителе (URL `streams`). Недоступный поток — disabled с причиной.
- **`ScanList`** — props: `pages: ScanSummary[][]`, `hasMore`, `onLoadMore`,
  `repo`; sentinel-элемент внизу через `IntersectionObserver`; состояние
  загрузки страницы локальное; строка = ссылка `?scan=<id>`.
- **`DeadlinePicker`** — props: `value: string|null` (`HH:MM`), `onChange`;
  рендерит `input[type=time]` + подсказку «завтра, 07:00 · через 7 ч 56 мин»
  (следующее наступление времени вычисляет сервер при POST — клиент
  показывает предпросмотр).
- **`AddStreamDialog`** — props: `scan: ScanDetail`, `missing: StreamOption[]`,
  `onSubmit(detectorId)`; шаги `pick → confirm(drift) → running` — локальный
  `useReducer`; drift-текст из `GET /api/scans/:id` (`headThen`, `headNow`,
  `filesChanged`).
- **`ScanHeader`**, **`PhaseLog`** (последние 20 фаз, моно, автоскролл с
  «pause on hover»), **`StatusBadge`**
  (`running|completed|stopped-deadline|stopped-manual|failed`).
- **`useUrlState`** — единственный владелец query: парсит/сериализует
  `view, scan, group, kind, detector, severity, verdict, q, file, repo,
path, streams, deadline, resume, add`; невалидные значения → дефолт.
- **`useScanProgress(id)`** — `EventSource` на `/api/scans/:id/progress`,
  при ошибке/недоступности — poll `GET /api/scans/:id` каждые 2 с;
  возвращает `ProgressEvent | null` и режим (`sse|poll`).

## 5. API-контракт UI ↔ сервер (loopback, JSON)

Сервер — часть `apps/cli` (`code-scanner ui [--port]`), `node:http`, без
фреймворков; читает `@codescan/history` (SQLite) и вызывает `runScan` с
`signal` и progress-callback в `ScanDeps`. Все ответы `application/json;
charset=utf-8`; ошибки — `{error: {code, message}}` с 4xx/5xx.

| Метод и путь                       | Запрос                                                                                             | Ответ                                                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/scans?limit&offset&repo` | `limit ≤ 100` (по умолчанию 50), `offset ≥ 0`, `repo` — часть имени репозитория                    | Массив `items` типа `ScanSummary`, общее число записей и `nextOffset` (число или `null`)                                                                                |
| `GET /api/scans/:id`               | —                                                                                                  | `ScanDetail = ScanSummary + {coverage: Record<streamId, {checked,skipped,errors}>, usage, configHash, reveal, addedStreams[{detectorId, at}], headNow?, filesChanged?}` |
| `GET /api/scans/:id/findings`      | `?kind&detector&severity&q&limit&offset` (фильтры опциональны; UI сначала грузит всё, ≤ 20k строк) | `{items: Finding[], total}` — `Finding` из `@codescan/core`, excerpt уже masked                                                                                         |
| `GET /api/scans/:id/files`         | `?verdict&directory&limit&offset`                                                                  | `{items: FileVerdict[], total}`                                                                                                                                         |
| `POST /api/scans`                  | `{targetDir, streams: string[], ossTools?: string[], deadlineAt?: ISO, resumeFrom?: id}`           | `201 {id}`; `409 {error.code:"scan-already-running"}` (один скан за раз); `422` — ошибка предварительной проверки с объяснением, что исправить                          |
| `POST /api/scans/:id/stop`         | `{}`                                                                                               | `202 {status:"stopping"}` → grace → `stopped-manual`                                                                                                                    |
| `POST /api/scans/:id/streams`      | `{detectorId, acknowledgeDrift?: true}`                                                            | `202 {jobId}`; `409 {error.code:"head-drift", headThen, headNow, filesChanged}` без `acknowledgeDrift` — политика см. §6                                                |
| `GET /api/scans/:id/progress`      | `Accept: text/event-stream`, `Last-Event-ID` для реконнекта                                        | события `progress`: `{done, total, perStream{...}, phase, at}`; `phase` `{name, detail?}`; терминальное `done` с итоговым статусом; keep-alive комментарий каждые 15 с  |
| `GET /api/streams`                 | —                                                                                                  | `{items: StreamOption[]}` — из конфига + preflight (какие потоки доступны, почему нет)                                                                                  |

Параметр `ossTools` принимает `gitleaks`, `fio` или оба значения.

Правила безопасности:

- Слушаем `127.0.0.1`. Допустимый `Host` — `localhost` или `127.0.0.1`;
  запросы с иным `Origin` → 403. Мутации требуют заголовок
  `X-Codescan-Request: 1` (кастомный заголовок → preflight CORS, форма из
  чужой вкладки не пройдёт) и `Content-Type: application/json`.
- В payload нет секретов: env-ключи не отдаём, только имена отсутствующих
  переменных в preflight-ошибках; excerpt — только masked; `reveal`-сканы
  в истории отсутствуют или помечены без excerpt (§6).
- `targetDir` — абсолютный путь, проверяется как git-репозиторий на этой
  машине; symlink-выход наружу не блокируем (это машина оператора), но путь
  логируем только как имя репозитория.
- SSE не несёт excerpt — только счётчики и фазы; лог фаз без путей файлов.
- Статические файлы одностраничного приложения — из `dist/` с
  `Cache-Control: no-store`, CSP `default-src
'self'` (без inline-скриптов, в отличие от single-file viewer).
