## ADDED Requirements

### Requirement: Проверенные метаданные переносимого summary

Переносимый экспорт истории MUST сохранять проверенные декодером
`piGate.status`, `piGate.usage` и `usage.piAttempts` в `summary.json` и
`findings.db`. Число попыток MUST оставаться отдельным от `usage.piCalls`.
Произвольные поля исходного summary MUST NOT переноситься.

#### Scenario: Экспорт скана с гейтом

- GIVEN завершённый скан с корректными статусом и расходом гейта
- WHEN история экспортируется в переносимый отчёт
- THEN `summary.json` и summary в `findings.db` содержат тот же проверенный блок `piGate`.

#### Scenario: Повторные вызовы модели

- GIVEN скан с `usage.piCalls=1` и `usage.piAttempts=3`
- WHEN история экспортируется
- THEN обе summary сохраняют `piCalls=1` и `piAttempts=3`.
