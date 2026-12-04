# Белый список вложенных полей находок

## Why

Аудит TASK-243 выявил обход проверяемого контракта.

## What Changes

Сводка `comparison.json` MUST переносить из `span` только целые положительные `startLine` и `endLine` с невозрастающим в обратную сторону диапазоном. В `piReviews` MUST сохраняться только корректные `sourceId`, `findingId`, `sourceDetector`, `verdict`, безопасный код `reason`, проекция `span` и разрешённые поля `provenance` (`providerId`, `modelId`, `modelRevision`, `routeFingerprint`, `detectorVersion`, `contractVersion`). Неизвестные вложенные поля MUST NOT попадать в сводку; некорректные диапазоны и отзывы пропускаются.

## Capabilities

- `demo-suite`: белый список вложенных полей находок.

## Impact

Локальная проверка синтетическими фикстурами. Потоки `agw`, `pi`, `oss` не меняют сетевой контракт; данные в AGW, корпоративный gateway и пользовательские детекторы не передаются.

## Non-goals

Новые потоки, запуск демо и изменение доставки не входят в задачу.
