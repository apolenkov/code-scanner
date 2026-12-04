## MODIFIED Requirements

### Requirement: Проверенные метаданные переносимого summary

Переносимый экспорт истории MUST сохранять проверенные декодером
`piGate.status`, `piGate.usage` и `usage.piAttempts` в `summary.json` и
`findings.db`. Число попыток MUST оставаться отдельным от `usage.piCalls`.
Произвольные поля исходного summary MUST NOT переноситься.
Адрес гейта в `scans.request_json` экспортируемой копии MUST переноситься без userinfo, query и fragment (старые записи хранили его дословно); исходная запись истории MUST NOT меняться.

#### Scenario: Экспорт скана с гейтом

- GIVEN завершённый скан с корректными статусом и расходом гейта
- WHEN история экспортируется в переносимый отчёт
- THEN `summary.json` и summary в `findings.db` содержат тот же проверенный блок `piGate`.

#### Scenario: Повторные вызовы модели

- GIVEN скан с `usage.piCalls=1` и `usage.piAttempts=3`
- WHEN история экспортируется
- THEN обе summary сохраняют `piCalls=1` и `piAttempts=3`.

#### Scenario: Старый адрес гейта с секретом

- GIVEN запись истории, где `request_json.piGate.url` содержит `user:pass@`, query и fragment
- WHEN история экспортируется в переносимый отчёт
- THEN в `findings.db` адрес без userinfo, query и fragment, а исходная запись не изменена.
