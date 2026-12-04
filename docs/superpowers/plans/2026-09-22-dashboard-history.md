# Dashboard History (T13) — Implementation Plan

> **Статус: архивный план (superseded).** Батч T13 выполнен — см. запись
> «Статус» ниже; документ сохранён как историческое свидетельство, его
> чекбоксы и таймлайн не являются списком текущих задач. Актуальные
> требования — `openspec/specs/`, эксплуатация —
> `README.md`. 2026-09-26: изменение заархивировано — ссылки на его
> материалы перенаправлены в
> `openspec/changes/archive/2026-09-25-init-code-scanner/`.
> На проверенном тогда кандидате дополнительная проверка находок моделью Jev
> требовала отдельного включения, а её результат сохранялся отдельно.
> 2026-09-23 владелец исключил эту функцию из продукта полностью; это решение
> распространяется и на hosted-, и на локальный вариант. Нижеописанные поля,
> потоки и интеграционные проверки судьи — исторический контекст, не требования
> к текущей системе. Не запускайте архивный план или его шаги.

> Указание о subagent-driven development ниже относится к исходному исполнению
> и сохранено для истории. Не используйте его как текущую команду.
>
> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development
> (или executing-plans). План описывает целевые контракты, но сам по себе не
> подтверждает прохождение гейтов.

**Статус:** T13 реализован и проверен на кандидате `10098b8` (код).
Семь обязательных проверок прошли: lint, typecheck, test (1006 passed,
3 opt-in skipped), build, format:check, spec:check, repo:lint. Браузерная
проверка подтвердила вход, FIO-скан, дозапуск gitleaks и экспорт на том же
SHA. Финальное независимое ревью — PASS. Доказательства сохранены в отдельном
рабочем каталоге.

**Goal:** центральная история `~/.code-scanner/history.db` + loopback
`code-scanner ui` с запуском/остановкой/дедлайном/resume сканов,
инкрементальной записью без пересканирования готового, дозапуском потока
на сохранённом tracked-множестве, каталогом с URL-state и портируемым
экспортом шести артефактов.

**Spec:** `openspec/changes/archive/2026-09-25-init-code-scanner/specs/dashboard-history/spec.md`
и `docs/design/2026-09-22-dashboard-brief.md` — оба утверждены; бриф §6
фиксирует owner-решения: drift — вариант A с confirm, oss-под-чекбоксы
раздельно, reveal — метка metadata-only, тема — system + localStorage.

**Tech:** Node 26 `node:sqlite` (sync, WAL), `node:http` без фреймворков,
React 19 + Vite + Tailwind 4 в `apps/dashboard`, переиспользование
`@codescan/viewer` через barrel.

**Out of scope:** локальный LLM-судья и remediation-workflow — не этого
батча. `jev`-judge остаётся opt-in флагом запуска (как в CLI).

## Global Constraints (binding, проверяются гейтами пакетов)

- **Код — English, доки — Russian** (`pnpm lang:check`); kebab-case +
  role-суффиксы файлов; слои по `eslint-config/boundaries.ts`; `let`
  запрещён в src; TDD: failing test → impl → зелёный пакетный гейт.
- **Политика masking не меняется**: `findings.excerpt_masked` остаётся;
  `reveal` — колонка `scans`. В истории только masked excerpt; reveal-
  скан пишет метаданные с excerpt `"…"` (контракт v1/v2 сохраняется).
- **StreamKey-контракт**: `groups_done.resume_key = "<sha>|<streamKey>"`;
  исторический `sha|oss` означает ПОЛНЫЙ oss-набор. Частичные ключи —
  `oss:fio`, `oss:gitleaks`; канонизация `sorted.join("+")`; полный набор
  tools схлопывается в точный ключ `oss` для совместимости со старыми
  ключами. При этом `scans.streams_json` хранит базовое покрытие `oss` как
  маркер, что завершён хоть один OSS-поток; по этому маркеру нельзя
  заключить, что выполнены оба инструмента. Восстановление покрытия
  поднабора использует исходный запрос и точные `scan_runs.detector_id` /
  `groups_done.resume_key` (`oss:fio`, `oss:gitleaks`).
  `:` безопасен: custom detector id валидируется `^[A-Za-z0-9_-]+$`.
- **OSS coverage — union-семантика, без кросс-subset переиспользования**:
  covered `oss` отклоняет `oss:fio`/`oss:gitleaks`; covered
  `oss:fio`+`oss:gitleaks` отклоняет `oss`; `oss:fio` → `oss` допускается
  и прогоняет оба инструмента заново. Никакого «частичного покрытия»
  между разными streamKey.
- **Неизменяемый исходный набор tracked-файлов**: сохраняется отдельно от
  результатов `files` — каждый путь и Git mode, а SHA-256 содержимого
  добавляется, если чтение прошло. Весь набор и явный признак полноты
  записываются атомарно до детекторов; полный пустой набор отличается от
  отсутствующего. Resume/add-stream используют все пути исходного набора,
  включая ещё не обработанные; новые пути не добавляются даже после
  подтверждения drift. Legacy-скан без полного набора отвечает 422 до
  чтения coverage/ключей и запуска детекторов.
- **Jev overlay привязан к конкретному fused-входу**: per-finding hash
  строится из канонических полей fused-находки, SHA затронутых файлов,
  атрибуции/версий детекторов, исходной confidence и masked excerpt.
  Overlay применяется, только если совпали этот hash и
  `jev@<model>+adapter-contract-1`; при устаревании он игнорируется.
  Принятое confidence пересчитывает severity через `severityFor`.
- **Один прогон за раз** на процесс (`scan-already-running`), кросс-
  процессная гонка решается fencing'ом (C3), не мьютексом в памяти.
- **SSE не несёт excerpt/путей** — только счётчики и фазы; лог фаз без
  содержимого файлов.
- **Файл ≤300 строк, complexity ≤20, cognitive ≤10** — текущая
  ESLint-политика репозитория.

## Binding contracts C1–C10

### C1. Миграция v2→v3 (и v1→v3)

`MIGRATIONS` получает V3 поверх приземлившихся V1/V2. Миграция в одной
транзакции с bump `user_version` (как v1/v2). V3 MUST сохранять строки
`files` включая read-phase вердикты и `error_code`, `groups_done`,
`findings`, `scans`. Гейт: апгрейд-тесты v1→v3 и v2→v3 на настоящих
старых схемах — v1-фикстура НЕ содержит `error_code` и read-phase rows
(naïve expectation `E_READ` из v1 — ошибка, см. ledger F5).

### C2. Content-versioned модель строк

- `findings.group_sha256` — sha256 группы, под которой находка записана
  (PK находок включает её: `INSERT OR IGNORE` не прячет новую версию).
- `files.sha256` — latest-wins (последняя эмиссия побеждает).
- Консолидированный каталог/экспорт исключают находку по КАЖДОМУ пути,
  чей текущий `files.sha256` ≠ `findings.group_sha256`. Проверка —
  per-path, не `paths[0]`: при изменении одного пути duplicate-группы
  stale-находка отваливается только на нём, валидная на соседнем пути
  остаётся (F1). Атрибуция пересчитывается; `staleFindings` — счётчик в
  detail API. Строки остаются в БД для аудита.

### C3. Владение прогоном — fencing, не heartbeat-age

- `run_lock` — singleton-строка; захват/кража — ОДНИМ атомарным UPSERT
  ДО первого `await` в acquire (F6: `computeDrift` до `acquireRun`
  запрещён — сначала лок, потом любой async).
- ВСЕ мутирующие записи прогона условлены owner-токеном в той же
  транзакции: `openScan`, `resumeScan`, `openStreamRun`, `recordGroup`,
  `recordFileRows`, `mergeStreamSkipped`, `recordJudgments`,
  `updateProgress`, `finishScan`, `finishScanRun`. Жёсткие пишут или
  бросают `HistoryOwnershipError`; мягкие (`updateProgress`, finish*)
  возвращают `false`. Потерявший владение writer прерывает прогон без
  finish-записей.
- Pulse-таймер стартует сразу после acquire и живёт через весь
  preflight/`buildDetectors` (может превышать staleMs — F6). Heartbeat —
  только сигнал живости для sweep/steal, никогда не доказательство
  владения. Гейт: реальный двухпроцессный тест (child process, не два
  handle в одном процессе) + тест «лок пережил длинный preflight».

### C4. Resume/retry fingerprint

- Fingerprint прогона = свежий `streamConfigHash` (streams + ossTools +
  internalDomains + roster + customSpecs + limits + judge — canonical
  sha256, plaintext в БД не хранится) + отсортированный `id@version`
  список заново построенных детекторов vs сохранённый `request.detectors`.
- Resume исходного скана восстанавливает ТОЛЬКО детекторы исходного
  request (`request_json.streams/ossTools`), НЕ union с covered keys
  (F2: `coveredStreamKeys ∪ request.streams` давал `oss:fio`+`oss`
  одновременно — запрещено; orchestrator выбирает детекторы по `Map` id).
- Незавершённый stream-run (`scan_runs` не в терминале) ретраит СВОЙ
  точный streamKey со своими `detector_fp` и `input_fp`, не request скана
  (F3).
- Любое несовпадение (config_hash, detectors, `detector_fp IS NULL`,
  старый fingerprint) → `422` ДО чтения `groups_done`/completed keys;
  гейт — spy на методах чтения ключей доказывает ноль вызовов (F7).
- Gitleaks binary identity: PATH-resolve → realpath → SHA-256 байт один
  раз → spawn по ЭТОМУ ЖЕ пути (нет повторного lookup — TOCTOU);
  дайджест в `detector.version` (`oss@0.1.0+gl:<hex>`) → в
  detectorVersion находок, кэш-ключ, fingerprint. `tools:["fio"]` не
  резолвит и не читает бинарь вообще.

### C5. Чувствительные входы — только отпечатки

- `internalDomains`, `roster`, `customSpecs` (endpoint/headers могут
  нести токены), env-значения НИКОГДА не пишутся plaintext'ом в
  `request_json`, `scan_runs.detail_json`, API-DTO, экспорт. Покрытие —
  `config_hash`; resume/add-stream реконструируют входы из ТЕКУЩЕГО
  config и сверяют отпечаток.
- Reveal-скан: метаданные + метка, без excerpt; reveal-прогон не
  resumeable (`422 resume-mismatch {reason:"reveal-scan"}`).
- Гейт (F4): синтетические sentinel-значения (уникальные строки-метки в
  roster/domains/customSpecs/env) проверяются на ФАКТИЧЕСКОМ id,
  вернувшемся из `POST /api/scans` (201), с asserted-успешным запуском;
  чтение БД WAL-aware (checkpoint или то же соединение); каждый sentinel
  ищется во ВСЕХ шести артефактах экспорта и API-ответах. Без
  pseudo-fixtures: только реальные входные каналы.

### C6. HTTP security gate

- Bind `127.0.0.1`; `Host` — `localhost` или `127.0.0.1`, порт сверяется.
- `Origin` при наличии обязан байт-в-байт равняться `http://${Host}`
  (точное сравнение, включая порт); `Origin: null` и прочее → 403;
  отсутствующий Origin допускается (curl/same-origin GET).
- `OPTIONS`/неизвестные методы → 403 без CORS-заголовков и без выполнения
  хендлера (ноль side effects). Мутации: POST-only,
  `Content-Type: application/json`, `X-Codescan-Request: 1`, опционально
  `CODESCAN_UI_TOKEN`.
- CSP `default-src 'self'` на HTML/статике dashboard; статика из `dist/`
  с `Cache-Control: no-store`; никакого untrusted HTML — lint-правило на
  `dangerouslySetInnerHTML`/`innerHTML`/`eval`/`new Function`/
  `document.write` в `apps/dashboard` и `apps/viewer` + grep-gate.

### C7. Экспорт = один согласованный снимок

- Модульная `backup(sourceDb, path)` из `node:sqlite` возвращает Promise —
  обязателен `await`. Порядок: backup живой БД во временный файл →
  открыть снимок read-only → скопировать ТОЛЬКО выбранный scan и его
  связанные строки в новую пустую portable `findings.db` → ВСЕ шесть
  артефактов (`index.html`, `findings.json`,
  `summary.json`, `remediation-plan.md`, `findings.sarif`, `findings.db`)
  строятся ТОЛЬКО из этой выбранной копии. Простое удаление чужих
  строк из снимка запрещено: они могут остаться в свободных страницах.
  `run_lock` в portable копию не переносится. Ноль чтений живой БД после снимка (F8:
  findings/files до `writeReport`, а `findings.db` после — запрещено).
- Temp dir 0700, файлы 0600, cleanup в `finally`; portable SQLite закрыт
  без нужды в WAL-sidecar. Публикация — staging + rename на той же
  файловой системе; failed write не оставляет половинчатый outDir.
- Гейт: второй ПРОЦЕСС пишет группы A/B в WAL во время экспорта —
  артефакты отражают один снимок; sentinel другого scan отсутствует во
  всех артефактах; тест failed report write.

### C8. Активный add-stream наблюдаем и останавливаем

- `run_lock`/activeJob имеет приоритет над терминальным `scans.status`:
  SSE для скана с живым stream-run стримит его события (не мгновенный
  `done`); Stop работает на активном job; подключение из другого
  процесса видит тот же приоритет (F10). ScanHeader показывает Stop
  при активном job, не только при `running`.

### C9. Обычный CLI и центральная история

- Один `randomUUID` scanId для центральной БД и локального `findings.db`;
  центральная БД — источник resume. CLI захватывает её lock и запускает
  pulse до preflight. Недоступность центра/занятый lock → ошибка до
  детекторов, без молчаливого перехода на локальную БД.
- Эмиссия: fenced central → local, в каждой БД одна транзакция. Сбой любой
  записи → abort допуска новых групп, ожидание уже активных задач, exit 2;
  закрытие БД и детекторов только после их завершения. Ошибка callback
  внутри `Promise.all` не должна оставлять фоновые записи после закрытия.
- Артефакты → локальный finish → центральный finish → сообщение об успехе.
  Сбой между БД оставляет явно незавершённый центральный прогон; resume
  читает только его ключи. Нет скрытого объединения ledger или
  распределённой транзакции. Утративший owner не пишет finish/release.
- Reveal-маскирование действует в обеих БД; summary — ограниченный набор
  счётчиков, без сериализации произвольного config/request/ошибки.
- Гейт: два запуска с одинаковым временем имеют разные ID; центральная и
  локальная БД одного скана используют один ID; инъекция сбоя в каждом
  sink не оставляет записей после close; долгий preflight сохраняет lock.

### C10. Единый формат API для сервера и дашборда

- Ответы списка `{scans,total}`; времена — Unix ms, `deadlineAt` запроса
  остаётся ISO. Статусы совпадают с SQLite (`stopped-manual` и
  `stopped-deadline` раздельно); `stopping` — только локальное ожидание UI.
- `runId`/`jobId` — число `scan_runs.rowid`; `head` опционален, drift HEAD
  допускает `null`. `StreamOption.tools` — массив id gitleaks/fio;
  отсутствие preflight означает «не проверен».
- `activeJob: ProgressDto | null`; SSE `done` несёт `{status,at}`. После
  него UI обновляет detail. Терминальный scan с активным stream-run
  продолжает SSE/poll и показывает Stop (C8).
- API-файл — `ApiFileRow` с hash/verdict/skipReason/errorCode/streams,
  не `FileVerdict`. На границе каталога UI преобразует его в viewer-модель
  только вместе с полным набором findings; неполную загрузку помечает.
- Гейт: настоящий `createUiServer` + настоящий HTTP-клиент (без mock
  ответов) проверяют дату, stopped-deadline, активный stream-run,
  nullable HEAD, два OSS-инструмента, четыре вердикта, SSE и fallback.

### C11. Исходный tracked manifest сохраняется до запуска детекторов

- Пакет P1 добавляет отдельное от `files` хранилище исходного набора:
  исходный относительный путь и Git mode обязательны; SHA-256 содержимого
  nullable и заполняется после успешного чтения.
- Список путей, доступные SHA и явный признак полноты фиксируются одной
  транзакцией до первого запуска detector. Полный пустой набор — полный
  manifest с нулём путей, а не отсутствие manifest. Результаты read-phase
  и детекторов остаются в `files` и не служат источником реконструкции
  набора.
- Resume и add-stream берут все пути только из этого manifest, включая
  ещё не обработанные. При drift система показывает различия и требует
  подтверждения, но после подтверждения не расширяет набор новыми путями.
  Для legacy-записи без полного manifest оба действия возвращают `422`
  до чтения coverage/completed keys и до запуска detector.
- Гейт: исходный набор включает необработанные пути; новые tracked-пути
  после подтверждения не попадают в дозапуск; пустой набор распознаётся;
  legacy-запись отклоняется без чтения ключей и вызова detector.

## Schema v3 delta (поверх v2 @389314b)

- `scans += request_json` (только несекретные поля: streams, ossTools,
  judge, detectors `id@version`, deadline) — не перезаписывается никогда.
- `findings += group_sha256` (NOT NULL через миграционный backfill:
  v1/v2-строки получают sha группы только если `paths_json` содержит
  пути и каждый путь имеет одинаковый непустой SHA-256 в `files` этого
  scan. Иначе строка сохраняется с `legacy:unknown` и исключается из
  consolidated view; запрещено угадывать по первому пути).
- `groups_done += run_id` (какой прогон записал ключ — контур
  `completedKeysForStream` фильтрует по fingerprint владельца).
- `scan_runs(rowid, scan_id, kind:"scan"|"stream", detector_id?,
detector_fp, input_fp, status, started_at, finished_at, done_at_start,
done_at_end, detail_json)` — detail только несекретный.
- `run_lock(id=1, owner_token, pid, heartbeat_at, stop_requested)` —
  singleton, атомарный UPSERT.
- `judgments(scan_id, finding_id, input_hash, judge_fp, confidence)` —
  overlay результата jev-judge по fused `finding_id` (без FK к raw
  findings), пишется fenced-writer'ом после judge-прохода. Fingerprint
  судьи — `jev@<model>+adapter-contract-1`; он добавляется в безопасные
  request metadata только при включённом судье, не как исполняемый
  detector. Версионированный `input_hash` считается для каждой fused-
  находки от её id/kind/severity, отсортированных пар path+текущий
  content SHA, отсортированной атрибуции detector id, span,
  detectorVersion, исходной confidence и masked excerpt. Каталог и экспорт
  применяют overlay только если совпали и этот hash, и fingerprint судьи;
  иначе сохраняют исходные confidence и severity. При совпадении задаётся
  judged confidence, severity пересчитывается по `severityFor(kind,
confidence)`. Raw findings не перезаписываются; незамаскированное
  содержимое не попадает в запись overlay.
- Индексы: `groups_done(scan_id, run_id)`, `findings(scan_id,
group_sha256)`, `scan_runs(scan_id)`.

### Следующая миграция: полный исходный tracked manifest

Текущая схема v3 не хранит полный исходный tracked-набор. Следующая
миграция после v3 MUST добавить отдельное хранилище manifest и явный
признак полноты. Каждая исходная запись хранит path и Git mode; content
SHA-256 — nullable, если файл не удалось прочитать. Запись manifest,
доступных SHA и признака полноты выполняется одной транзакцией до первого запуска
детектора. Нулевая строка при признаке complete означает корректный
пустой manifest. Строки `files` остаются результатами и не используются
для восстановления legacy-набора. Resume/add-stream на legacy-записи без
полного manifest возвращают `422` до чтения coverage/completed keys и
запуска детекторов. Миграционные тесты обязаны покрыть апгрейд v3 и
отсутствие manifest у legacy-скана.

## API surface (frozen — бриф §5, ошибки из ревью)

```
GET  /api/health → {ok:true}
GET  /api/streams?target=<abs> → {options: StreamOption[]}
GET  /api/scans?limit&offset&status&repo → {scans,total}
GET  /api/scans/:id → ApiScanDetail | 404
GET  /api/scans/:id/findings?kind&detector&severity&q&limit&offset
GET  /api/scans/:id/files?verdict&directory&limit&offset
GET  /api/scans/:id/drift → DriftInfo | 422 not-a-repo
GET  /api/scans/:id/progress → SSE snapshot/done (activeJob приоритет, C8)
POST /api/scans {targetDir,streams[],ossTools?,judge?,deadlineAt?,
     resumeFrom?,reveal?} → 201 {id} | 409 scan-already-running
     | 422 invalid-request|unknown-stream|empty-oss-tools|not-a-repo|
       preflight-failed|deadline-past|resume-mismatch|inputs-drift|
       original-file-set-unavailable
POST /api/scans/:id/streams {detectorId,ossTools?,acknowledgeDrift?}
     → 202 {jobId=scan_runs.rowid} | 409 scan-already-running|
     stream-present|head-drift(DriftInfo) | 422 original-file-set-unavailable|
     …|detector-fp-mismatch
POST /api/scans/:id/stop → 202 {status:"stopping"} — ставит
     stop_requested в run_lock (виден чужому живому владельцу на pulse)
POST /api/scans/:id/report {outDir?} → 201 {outDir,files[]} | 422
```

`{error:{code,message,details?}}`; details несут только безопасные поля
(id@version, имена полей — не значения). DTO: `ApiScanSummary`,
`ApiScanDetail` (+coverage/request/addedStreams/runs/activeJob/
staleFindings), `ApiFileRow`, `DriftInfo` (headSha vs baseline +
added/removed/modified по porcelain M/T/U/C/A/D и index∖stored),
`ProgressDto`, `StreamOption` (`tools` только у oss). `DETECTOR_IDS=
["agw","pi","oss"]`, `OSS_TOOLS=["gitleaks","fio"]` — порядок фиксирован.

## Task packets

Каждый пакет — отдельная область файлов и runnable gate. `→` — «зависит
от». Пакеты в одном ряду могут идти параллельно (области не пересекаются).

| #                                                            | Владение (только эти модули)                                                                                      | Содержимое                                                                                                                                                                                                                                            | Gate                                                                                                                                                                               |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1                                                           | `packages/history/src/*`                                                                                          | v3-миграция (C1), затем отдельная миграция полного исходного manifest (C11), новые колонки/таблицы, fencing-методы, `completedKeysForStream`, consolidated read (C2), `busy_timeout`, backup-снимок для экспорта                                      | `pnpm --filter @codescan/history test` + typecheck; тесты: v1→v3, v2→v3, v3→manifest, пустой и legacy manifest, per-path stale, двухпроцессный fencing, steal после staleMs        |
| P2                                                           | `packages/core/src/application/*` + `domain/finding-kind.ts`                                                      | `OSS_TOOLS`, `ScanConfig.ossTools`, streamKey в `resumeKey`, `StreamHashInput += ossTools/customSpecs`, эмиссия non-checked (уже есть — закрепить тестом)                                                                                             | `pnpm --filter @codescan/core test`; тесты канонизации `oss:fio+gitleaks`≡`oss`                                                                                                    |
| P3                                                           | `packages/detectors/src/oss/*`                                                                                    | `OssDetectorOptions.tools` (fio-only не трогает gitleaks), binary identity (resolve→realpath→sha256→spawn same path), `version += +gl:<hex>`                                                                                                          | `pnpm --filter @codescan/detectors test`; тесты same/diff bytes, missing fp, FIO-only без чтения бинаря                                                                            |
| P4                                                           | `packages/core/src/infrastructure/git-discovery.adapter.ts` (+test)                                               | `gitHeadSha`, `worktreeStatus` (porcelain: modified/deleted сплит, index∖stored)                                                                                                                                                                      | vitest этого файла: synthetic git repo, drift-классы                                                                                                                               |
| P5                                                           | `apps/cli/src/scan-command.ts`, `run-report.ts`, `wire-detectors.ts`, `scan-input.ts`, новый `central-history.ts` | центральный sink `~/.code-scanner/history.db` плюс per-report `findings.db` по C9, ossTools plumbing, сборка fingerprint-входов (без plaintext)                                                                                                       | `pnpm --filter @codescan/cli test`; e2e scan → один ID в обеих БД                                                                                                                  |
| P6 → P1                                                      | `apps/cli/src/ui-server.ts`, `ui-security.ts`, `ui-api.ts`, `ui-static.ts`                                        | node:http сервер, C6-гейт, read-API, static из `apps/dashboard/dist`                                                                                                                                                                                  | vitest `ui-*`: Host/Origin/OPTIONS/CT мутации, CSP, контракт JSON, 404/422                                                                                                         |
| P7 → P1,P2,P3,P4,P5                                          | `apps/cli/src/ui-run-manager.ts`, `ui-export.ts`, `ui-resume.ts`, `ui-streams.ts`                                 | acquire-before-await + pulse через preflight, resume fingerprint restore, add-stream на сохранённом manifest всех исходных tracked-файлов + drift-confirm только по ним, export по C7 с Jev overlay, SSE с приоритетом activeJob, stop через run_lock | vitest: spy «нет чтения ключей при mismatch», union/subset таблица OSS, stopped/empty/legacy manifest, lease пережил staleMs-preflight, export под A/B-писателем из child-процесса |
| P8                                                           | `apps/viewer/src/*` (barrel)                                                                                      | `GroupBy += "file"`, `FindingFilter += verdict,q`, `renderGroupHeader`, `showId`, FileDrawer в barrel, токены цвета                                                                                                                                   | `pnpm --filter @codescan/viewer test` зелёный без регрессий                                                                                                                        |
| P9 → P8 (API контракт frozen — параллельно с P6/P7 по мокам) | `apps/dashboard/` (новый app)                                                                                     | Vite+React19+Tailwind4 scaffold, `useUrlState`, `useScanProgress` (SSE→poll), NightScale, StreamCheckboxes, ScanList, DeadlinePicker, ScanHeader, PhaseLog, StatusBadge, AddStreamDialog (pick→confirm→running), темы system+localStorage             | `pnpm --filter @codescan/dashboard test` + `build`; jsdom-тесты url-state round-trip, SSE→poll fallback, drift-confirm ветка                                                       |
| P10 → P6,P7,P9                                               | `apps/cli` e2e + `packages/e2e` fixtures                                                                          | `code-scanner ui` e2e: запуск→прогресс→stop/deadline→resume→add-stream→export-equivalence (шесть артефактов == CLI-отчёту по shape), sentinel-проверки C5, browser acceptance C8                                                                      | `pnpm test` + `pnpm lint && pnpm typecheck && pnpm build && pnpm format:check && pnpm spec:check && pnpm repo:lint`                                                                |

Порядок исполнения: P1 первым (все зависят), затем волна
{P2,P3,P4,P8} параллельно, затем {P5,P6} ∥ {P9-scaffold}, затем P7,
затем P9-views, затем P10. Коммит на пакет после зелёного гейта.

### Seam contracts (что пакет производит для соседей)

Имена — binding: соседний пакет пишется против этих подписей, расхождение
= дефект интеграции. Детали реализации внутри пакета свободны.

- **P1 → все**: `openHistory(dbPath)` расширяется: `acquireRun(scanId,
owner, staleMs) → token | undefined` (атомарно, до await),
  `pulseRun(token)`, `releaseRun(token)`, `requestStop(scanId)` (ставит
  `stop_requested`, работает на чужом живом прогоне),
  `openStreamRun(scanId, streamKey, detectorFp, inputFp) → runId`,
  `completedKeysForStream(scanId, streamKey, fp) → Set<string>` (ключи
  только прогонов с совпавшим fp), `consolidatedFindings(scanId)`,
  `consolidatedFiles(scanId)` (per-path freshness, C2),
  `staleFindingsCount(scanId)`, `backupTo(file) → Promise` (обёртка над
  модульной `backup(db, file)` из `node:sqlite`, C7). Все mutating-методы
  принимают owner-token.
  `HistoryOwnershipError` экспортируется из barrel.
- **P2 → P3,P5,P7**: `OSS_TOOLS = ["gitleaks","fio"]` (domain),
  `streamKeyOf(stream, ossTools?) → string` (канонизация схлопывания),
  `ScanConfig.ossTools?: readonly OssTool[]`, `StreamHashInput +=
ossTools, customSpecs` (canonical hash, plaintext не сохраняется).
  `resumeKey(group, streamKey)` — та же строковая форма.
- **P3 → P7**: `OssDetectorOptions.tools?: readonly OssTool[]`
  (default — оба); `detector.version = "oss@0.1.0+gl:<sha256>"` когда
  gitleaks активен; fio-only версия без `+gl:` и без чтения бинаря.
- **P4 → P7**: `gitHeadSha(dir) → string | undefined`,
  `worktreeStatus(dir, storedPaths) → {filesAdded, filesRemoved,
filesModified}` — porcelain-классы M/T/U/C/A → modified, D ∪
  stored∖index → removed, index∖stored → added; rename = remove+add.
- **P5 → P6,P7**: `openCentralHistory() → HistoryStore` (defaultHistoryPath),
  `buildRequestFingerprint(resolved) → {configHash, detectors:
"id@version"[], request: RequestJson}` — plaintext-входы не выходят.
- **P6 → P9,P10**: `createUiServer({store, runManager, staticDir,
token?}) → {url, port, close}`; DTO-типы из раздела API — единственный
  источник форм для клиента.
- **P7 → P6**: `RunManager` с `start(req)`, `stop(scanId)`,
  `addStream(scanId, req)`, `exportReport(scanId, outDir?)`,
  `progress(scanId) → ProgressDto`, `subscribe(scanId, listener)` для SSE.
- **P8 → P9**: barrel экспортирует `FindingsTable`, `FilesTable`,
  `FilterBar`, `FilterSelect`, `SeverityBadge`, `VerdictBadge`,
  `FileDrawer`, `model.ts` (`GroupBy` включая `"file"`, `FindingFilter`
  включая `verdict`,`q`, `groupFindings`, `filterFindings`, `distinct`).
  Глубокие импорты `apps/viewer/src/*` запрещены boundary-правилом.
- **P9 → P10**: `apps/dashboard` собирается `vite build` в `dist/`,
  который P6 отдаёт как staticDir; e2e поднимает настоящий сервер.

## Findings ledger (t13-plan-verdict.json → контракт/гейт)

| #   | Verdict finding                                                           | Закрытие                                                                                                                                                                                               | Где проверяется                                                 |
| --- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| F1  | duplicate-группы: проверка только `paths[0]`                              | C2 per-path freshness против `files.sha256` каждого пути + пересчёт атрибуции                                                                                                                          | P1: тесты разделения группы (изменён только b.ts / только a.ts) |
| F2  | resume даёт `oss:fio`+`oss` одновременно                                  | C4: resume строит детекторы ТОЛЬКО из request_json; единый алгоритм восстановления                                                                                                                     | P7: тест FIO-only resume, отсутствие двойного oss               |
| F3  | retry add-stream сверял только version                                    | C4: `scan_runs.detector_fp` + входной отпечаток прогона сверяются ДО ключей; drift roster/domains → отказ                                                                                              | P1 (схема) + P7 (тесты смены roster/domains)                    |
| F4  | plaintext-проверки ложно-зелёные                                          | C5: реальный id из 201, настоящие sentinel-входы, WAL-aware чтение, все артефакты                                                                                                                      | P10: e2e sentinel-тест                                          |
| F5  | приёмочные примеры противоречат helpers                                   | План не несёт исполняемых сниппетов; acceptance в пакетах формулируется на реальных контрактах (openScan→running запрещает resumeScan; completedGroup default path; runs[] индексы; v1 без error_code) | P1/P7: тесты пишутся против реальных helpers                    |
| F6  | acquire после async computeDrift; «2 процесса» в одном; нет lease>staleMs | C3: UPSERT до первого await; реальный child-process тест; pulse живёт через preflight                                                                                                                  | P7: три отдельных теста                                         |
| F7  | отказ до чтения ключей не доказан                                         | C4: spy на completedKeys*/ledger-read = 0 вызовов; таблица OSS union/subset кейсов                                                                                                                     | P7: spy-тесты + явная таблица разрешённых/запрещённых сочетаний |
| F8  | экспорт читал разные состояния                                            | C7: backup→read-only снимок→новая DB одного scan→все артефакты из неё                                                                                                                                  | P7: группа, записанная во время экспорта, не размывает снимок   |
| F9  | renderScanReport — псевдокод                                              | План фиксирует только контракты DTO; реализация обязана компилироваться под `pnpm typecheck` (нет unknown-as-object)                                                                                   | P7 gate = typecheck+test                                        |
| F10 | активный add-stream ненаблюдаем при терминальном статусе                  | C8: приоритет activeJob/run_lock в SSE и Stop, включая чужой процесс                                                                                                                                   | P7 unit + P10 browser                                           |
| F11 | catalogGroups: пустой q ломал kind-фильтр                                 | path-match исключение только при непустом q                                                                                                                                                            | P9/P8: тест kind-фильтра без поиска                             |
| F12 | (доп. коррекция экспорта) cross-process WAL                               | C7: тест с реальным вторым процессом-писателем A/B в WAL + failed report write                                                                                                                         | P7                                                              |

## Review focus (спека молчит — план закрепляет)

- `total` на resume может меняться при эволюции индекса — прогресс
  показываем run-local/scan-level кумулятивно; тест в P7.
- `groups_done` ~1e5+ строк на монорепах — индексы покрывают; принято.
- sha256 низкоэнтропийных входов словарно перебираем при чтении файла —
  периметр 0600/0700 (как у masked excerpts); принято.
- Переименование файла = removed+added (нет rename-tracking) — DriftInfo
  считает старый путь removed; тест в P4.
- reveal+resume и reveal+add-stream отклоняются явно — тесты в P7.

## Verification (финальный гейт батча)

- [ ] Все пакетные гейты зелёные на SHA реализации.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build &&
pnpm format:check && pnpm spec:check && pnpm repo:lint`.
- [ ] Browser acceptance (agent-browser, named session): ночная шкала с
      дедлайн-маркером, stop/deadline, resume-карточка, add-stream drift-
      confirm, URL restore (deep link), все group-by + фильтры, тема
      system/localStorage, фокус-кольца и keyboard-nav (`/`,`g`,Esc),
      `prefers-reduced-motion`, drawer <1024px снизу.
- [ ] Отчёт исполнителя: список запущенных команд и их вывод — без
      заявлений «passed» на незапущенном.
