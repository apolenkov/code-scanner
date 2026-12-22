# github-workflows Specification

## Purpose

Спецификация описывает workflow GitHub Actions: запуск, закрепление действий, состав CI, мутационных тестов и проверок публичного репозитория.

## Requirements

### Requirement: Ручной запуск и закрепление workflow

Каждый workflow в `.github/workflows` SHALL запускаться только по `workflow_dispatch`. Каждое внешнее действие
MUST быть закреплено по полному SHA с комментарием версии, checkout MUST NOT сохранять токен в репозитории,
зависимости MUST ставиться по lock-файлу.

#### Scenario: Правка workflow

- **WHEN** в workflow появляется триггер кроме ручного запуска или действие без полного SHA
- **THEN** тест `tools/repository/workflows.test.ts` завершается ошибкой

### Requirement: Проверки GitHub CI

CI по ручному запуску (`workflow_dispatch`) SHALL проверять формат, ESLint с защитой от подавлений, типы, сборку, тесты с
действующими порогами покрытия, OpenSpec и гигиену репозитория. CI SHALL проверять локальные
ссылки в автономном режиме, если проверка проходит в чистом checkout. CI SHALL проверять Gitleaks
дерево коммита и всю историю, выполнять `pnpm audit` уровня high, smoke собранного CLI и `test:ci`
с обязательным Gitleaks.

#### Scenario: Секрет в истории

- **WHEN** проверяемый коммит содержит секрет, который следующий коммит удалил
- **THEN** шаг Gitleaks по истории завершается ошибкой

#### Scenario: Ошибка в спецификации или структуре

- **WHEN** ручной запуск CI выполняется на коммите с ошибкой в OpenSpec или с нарушением правил `repo:lint`
- **THEN** соответствующий шаг CI завершается ошибкой

### Requirement: Ручной запуск мутационных тестов

Мутационные тесты ядра SHALL запускаться отдельным процессом по ручному запуску
(`workflow_dispatch`) и в полном локальном наборе `pnpm check:full`.

#### Scenario: Ручной запуск и полный набор

- **WHEN** запущен workflow `mutation.yml` или `pnpm check:full`
- **THEN** мутационные тесты ядра выполняются; обычная отправка ветки их не запускает

### Requirement: CodeQL и Scorecard

CodeQL для JavaScript и TypeScript с набором `security-and-quality` и Scorecard SHALL запускаться по ручному запуску (`workflow_dispatch`) только в публичном репозитории. Действия GitHub SHALL использовать полные SHA.

#### Scenario: Закрытый репозиторий

- **WHEN** GitHub запускает один из процессов в закрытом репозитории
- **THEN** GitHub пропускает задание без ошибки и без публикации SARIF

#### Scenario: Публичный репозиторий

- **WHEN** GitHub запускает один из процессов в публичном репозитории
- **THEN** условие разрешает старт задания
