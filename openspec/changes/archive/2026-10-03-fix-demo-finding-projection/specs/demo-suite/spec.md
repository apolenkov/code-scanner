## ADDED Requirements

### Requirement: Белый список вложенных полей находок

Сводка `comparison.json` MUST переносить из `span` только целые положительные `startLine` и `endLine` с `endLine >= startLine`. В `piReviews` MUST сохраняться только корректные `sourceId`, `findingId`, `sourceDetector`, `verdict`, безопасный код `reason`, проекция `span` и разрешённые поля `provenance` (`providerId`, `modelId`, `modelRevision`, `routeFingerprint`, `detectorVersion`, `contractVersion`). Неизвестные вложенные поля MUST NOT попадать в сводку; некорректные диапазоны и отзывы пропускаются.

#### Scenario: проверка регрессии

- GIVEN находка с дополнительными полями `excerpt` и `context` внутри диапазона, отзыва и происхождения
- WHEN формируется сводка сравнения
- THEN разрешённые метаданные сохранены, сырой контекст отсутствует.
