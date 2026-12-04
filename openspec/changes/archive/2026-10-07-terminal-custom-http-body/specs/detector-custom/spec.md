## ADDED Requirements

### Requirement: Освобождение тела HTTP-отказа

Custom HTTP-детектор SHALL отменить незачитанное response body при каждом отвергнутом HTTP-статусе, включая nonretryable ответ и последнюю retryable попытку. Ошибка отмены SHALL NOT раскрывать сообщения транспорта или заменять безопасный `custom-http-failed` код.

#### Scenario: Окончательный отказ с открытым телом

- **WHEN** endpoint отвечает 403 или последним 429/5xx с незавершённым body
- **THEN** body отменён до terminal-возврата custom-http-failed
