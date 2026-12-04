## ADDED Requirements

### Requirement: Модель только из ответа endpoint

Endpoint pin probe MUST требовать непустую строку `model` в каждом ответе. Отсутствующая, нестроковая или пустая модель MUST оставлять запуск незакреплённым; requested model MUST NOT подставляться вместо reported identity. Причина отказа MUST NOT содержать значение модели, URL или ключ.

#### Scenario: Неполный паспорт модели

- GIVEN system_fingerprint и route header присутствуют
- WHEN ответ не содержит непустую строку model
- THEN probe возвращает ok=false с безопасной причиной о model.
