# pull-request-checks Specification

## Purpose

Спецификация описывает лёгкий workflow GitHub Actions для запросов на слияние: состав проверок, права токена и границу с полным CI.

## Requirements

### Requirement: Лёгкие проверки запроса на слияние

Workflow `.github/workflows/pr.yml` SHALL запускаться на каждый pull request и по ручному запуску.
Он SHALL проверять формат, типы, структуру папок, ESLint с защитой от подавлений по файлам, изменённым в
запросе, орфографию и модульные тесты пакетов core, detectors, report, history, dashboard и viewer.

#### Scenario: Запрос с ошибкой линтера

- **WHEN** запрос меняет TypeScript-файл с нарушением правила ESLint
- **THEN** задача `lint` завершается ошибкой

#### Scenario: Запрос без кода

- **WHEN** запрос меняет только Markdown
- **THEN** ESLint пропускает проход по файлам, а остальные проверки выполняются

### Requirement: Лёгкий workflow не расширяет права и состав проверок

Токен `pr.yml` MUST иметь только `contents: read`, каждое внешнее действие MUST быть закреплено по полному SHA,
зависимости MUST ставиться по lock-файлу. `pr.yml` MUST NOT запускать сборку, аудит, Gitleaks, покрытие и
мутационное тестирование: они остаются в полном CI и в pre-push.

#### Scenario: Правка workflow

- **WHEN** в `pr.yml` появляется действие без SHA, право записи или тяжёлая команда
- **THEN** тест `tools/pr-workflow.test.ts` завершается ошибкой
