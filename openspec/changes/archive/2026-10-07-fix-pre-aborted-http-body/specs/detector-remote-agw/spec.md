## ADDED Requirements

### Requirement: Наблюдение отказа тела при отмене

Общий ограниченный reader HTTP MUST наблюдать rejection уже созданного чтения даже при ранее отменённом signal. Операция MUST сохранять контролируемую ошибку отмены и MUST NOT оставлять unhandled rejection после возврата.

#### Scenario: Signal отменён до reader

- GIVEN полученное тело HTTP сообщает отказ чтения
- WHEN общий signal уже отменён до первого reader.read
- THEN возвращается типизированная ошибка отмены
- AND pending чтение не создаёт unhandled rejection.
