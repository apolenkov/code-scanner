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
`format`, `lint`, `ls-lint`, `spell`, `typecheck`, `layers`, `copies`, `spec:check`,
`repo:lint`, `docs:links`, `build`, smoke собранного CLI и `test:ci` с
обязательным Gitleaks. Gitleaks и Lychee ставятся из релизов с проверкой
SHA-256. Мутационные тесты ядра вынесены в `.github/workflows/mutation.yml`.

При отправке pre-push сначала выполняет статические проверки всего репозитория по
именам скриптов из `standards/checks.json`, в том числе полный ESLint и типы.
Прежде отправка укладывалась в минуту и полный ESLint пропускала; общий стандарт
кода требует его в хуке, поэтому предел снят. При откате и отправке в `main`
затем параллельно идут остальные шаги `pnpm check:full`, кроме mutation: она
длится около трёх минут и остаётся в ручном `pnpm check:full`, обязательном перед
слиянием.

## Последствия

PR не получает статус проверок сам: полный набор перед слиянием запускает тот,
кто готовит изменение, а `ci.yml` — по необходимости. Релизный архив собирается
локально.
