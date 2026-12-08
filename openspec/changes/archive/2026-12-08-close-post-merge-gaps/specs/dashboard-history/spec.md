## MODIFIED Requirements

### Requirement: Покрытие pi из истории совпадает с отчетом

Пользователь дашборда и отчета из истории MUST видеть в покрытии потока `pi` тот же статус файла,
что в `summary.json` CLI `scan`: непрочитанный файл и технический пропуск `skipped`, ошибка
`errors`. Прогон без `pi` MUST NOT добавлять файлу статус этого потока. Дозапуск `pi` на
готовом скане MUST записывать статус файлам, которые `pi` не получает, по ходу дозапуска, не
дожидаясь, пока поток войдет в список потоков скана.

#### Scenario: двоичный файл с включенным pi

- **GIVEN** завершенный прогон с потоками `oss` и `pi` над текстовым и двоичным файлом
- **WHEN** покрытие читается из истории
- **THEN** у `pi` `checked: 1, skipped: 1, errors: 0`.

#### Scenario: pi дозапущен на скане с oss

- **GIVEN** скан с потоком `oss` над двоичным файлом, символической ссылкой и нечитаемым файлом
- **WHEN** из дашборда дозапускается `pi`
- **THEN** у всех трех файлов есть статус потока `pi`: пропуски `skipped`, ошибка чтения в покрытии `errors`.

### Requirement: Ленты гейтов в API

`ProgressDto.gates?` и `ApiScanDetail.gates?` MUST нести
`Record<stream, {state, errors, pendingFiles, attempt?, maxAttempts?, lastError?}>`,
вычисленный одной серверной функцией из `files`/`scan_runs`/
`stream_state_json`/живого трекера. `skipped` MUST означать «пропущен и
скан ещё идёт», `awaiting-finish` — «пропущен и скан завершён»,
`retrying` — «идёт добивка либо хвосты её ждут». `stalled` клиент MUST
считать сам по `streamActivity`. `errors` MUST считать ошибки так же,
как покрытие: непрочитанный файл входит в `errors`, но не в
`pendingFiles`, и не означает потраченных попыток повтора.

#### Scenario: гейты завершённого скана с пропуском

- GIVEN завершённый скан: `agw` пропущен, `oss` проверен
- WHEN `GET /api/scans/:id`
- THEN `gates.agw.state` — `awaiting-finish`, `gates.oss.state` — `ok`.

#### Scenario: нечитаемый файл в гейтах

- GIVEN завершённый скан с одним файлом, который не удалось прочитать
- WHEN `GET /api/scans/:id`
- THEN у потока `state` — `errors`, `errors` — 1, `pendingFiles` — 0, `attempt` отсутствует.
