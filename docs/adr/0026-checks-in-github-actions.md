# 0026. Проверки в GitHub Actions

- Статус: принято
- Дата: 2026-11-22
- Заменено: —

## Контекст

Основные проверки выполняются локально в хуках. Для ревью полезен и прогон на
чистой машине, результат которого виден в GitHub.

## Решение

Workflow GitHub Actions запускаются только вручную (`workflow_dispatch`):
`ci.yml`, `mutation.yml`, `codeql.yml`, `scorecard.yml` и `release-sign.yml`. На
pull request, push и по расписанию проверки не идут. Действия закреплены по
полному SHA; это и ручной запуск проверяет тест `tools/repository/workflows.test.ts`.

`.github/workflows/ci.yml` на `ubuntu-latest` проверяет Gitleaks дерево коммита и
всю историю (полный checkout), выполняет `pnpm audit --audit-level high`,
`format:check`, `lint`, `typecheck`, `layers`, `copies`, `spec:check`,
`repo:lint`, `docs:links`, `build`, smoke собранного CLI и `test:ci` с
обязательным Gitleaks. Gitleaks и Lychee ставятся из релизов с проверкой
SHA-256. Мутационные тесты ядра вынесены в `.github/workflows/mutation.yml`.

Отправка ветки должна укладываться в минуту. При откате и отправке в `main`
pre-push запускает шаги `pnpm check:full` параллельно, без mutation и без ESLint
по всему репозиторию: mutation идёт около трёх минут, а кэш ESLint пропускает
ошибки типов в соседних файлах. Оба шага остаются в ручном `pnpm check:full`,
обязательном перед слиянием.

## Последствия

PR не получает статус проверок сам: полный набор перед слиянием запускает тот,
кто готовит изменение, а `ci.yml` — по необходимости. Релизный архив собирается
локально.
