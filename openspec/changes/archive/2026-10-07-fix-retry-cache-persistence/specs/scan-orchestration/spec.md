## ADDED Requirements

### Requirement: Завершение записи post-pass retry

Успешные результаты post-pass retry MUST быть сброшены из буфера кэша до возврата runScan. Финальный flush MUST идти последовательно после уже запланированных flush. Его отказ MUST сообщаться безопасным кодом cache-flush-failed без исходного сообщения адаптера.

#### Scenario: Успешный retry сохраняется

- GIVEN группа сначала возвращает error, затем успешно проверяется
- WHEN следующий запуск открывает новую cache instance с тем же содержимым и настройками
- THEN результат используется без повторного вызова детектора.

#### Scenario: Ошибка записи после retry

- GIVEN retry восстановил группу
- WHEN финальный flush отказывает
- THEN запуск сообщает cache-flush-failed.
