## ADDED Requirements

### Requirement: Ядро не зависит от AGW

Файлы `packages/core/src` без суффикса `.test.` SHALL NOT импортировать `@codescan/detectors`. Упоминания `agw` в этих файлах SHALL ограничиваться allowlist сохранённых идентификаторов, проверяемым тестом.

#### Scenario: Новый импорт

- **WHEN** файл ядра импортирует `@codescan/detectors`
- **THEN** тест границы падает
