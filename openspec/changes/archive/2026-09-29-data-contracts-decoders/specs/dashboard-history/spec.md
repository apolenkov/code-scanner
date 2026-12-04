# Spec: dashboard-history

## ADDED Requirements

### Requirement: Единый разбор сохранённого JSON и контракта UI

Сохранённый JSON истории MUST разбираться одним кодом на поле. Значение
`scans.summary_json` MUST читаться через `decodeScanSummary`: часть с
неверной формой (`usage`, `timings`, `pi.piCoverage`, `pi.piProvenance`,
`pi.layaAssessments`) MUST считаться отсутствующей, а не приводиться по
типу. Выгрузка отчёта MUST завершаться ошибкой `export-metadata-invalid`,
если нужная ей часть отсутствует, а `piProvenance` MUST иметь ровно
известные ключи и безопасные значения. Значение `scans.request_json`
MUST проверяться при чтении строки: неверное обязательное поле (`streams`,
`detectors`, `maxFileBytes`, `inputHashes`) или необязательное поле
MUST давать ошибку `history: scans.request_json holds invalid <поле>`.

События SSE `progress` и `done` в дашборде MUST проходить структурную
проверку; событие неверной формы MUST закрывать поток и вызывать
`onError`, не доходя до представлений. Объявления HTTP-контракта на
сервере и в дашборде MUST быть связаны автоматической проверкой типов,
которая падает в `pnpm typecheck` при переименовании, добавлении или
изменении типа поля только с одной стороны.

#### Scenario: piProvenance с лишним ключом

- **WHEN** в `summary_json` лежит `pi.piProvenance` с ключом вне
  известного набора
- **THEN** выгрузка отчёта завершается `export-metadata-invalid`

#### Scenario: Неполный request_json

- **WHEN** `request_json` равен `{"v":1}`
- **THEN** чтение скана бросает `history: scans.request_json holds invalid streams`

#### Scenario: Событие progress неверной формы

- **WHEN** сервер присылает `progress` с `done: "x"`
- **THEN** вызывается `onError`, `onProgress` не вызывается
