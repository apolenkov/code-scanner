# 0026. Проверки в GitHub Actions

- Статус: принято
- Дата: 2026-11-22
- Заменено: —

## Контекст

Проверки выполнялись локально в pre-push. Для ревью нужен статус проверок,
который виден непосредственно в pull request.

## Решение

`.github/workflows/ci.yml` на `ubuntu-latest` на push в `main` и на каждый PR:
`format:check`, `lint`, `typecheck`, `build`, `test:ci`. Для тестов `tools/` CI ставит
Gitleaks 8.30.1 из релиза с проверкой SHA-256. Полный гейт
(Gitleaks, commitlint, OpenSpec, документация, mutation, scale-smoke) остаётся в
pre-push: ему нужны локальные Gitleaks, lychee и Chrome.

## Последствия

PR показывает статус проверок без локального прогона ревьюера. Релизный архив
по-прежнему собирается локально.

## Дополнение 2026-12-06

CI дополнительно проверяет Gitleaks дерево коммита и всю историю (полный
checkout), выполняет `pnpm audit --audit-level high`, smoke собранного CLI и
`test:ci` с обязательным Gitleaks. Мутационные тесты ядра вынесены в
`.github/workflows/mutation.yml`: раз в неделю, вручную и при правке
мутируемых модулей, модулей, которые они импортируют, их тестов,
конфигурации или lockfile. В pre-push остаются
commitlint, mutation на каждом push, scale-smoke, внешние ссылки и диаграммы
Mermaid. Уточнение к решению: `spec:check`, `repo:lint` и автономная
проверка ссылок шли в CI и до этого дополнения.

Дополнение 2026-12-16: проверки `.github/workflows/ci.yml`, `mutation.yml`,
`codeql.yml` и `scorecard.yml` запускаются только вручную через
`workflow_dispatch`; на PR, push и по расписанию они больше не идут, а полный
гейт остаётся в pre-push.

Дополнение 2026-12-19: на каждый PR и по ручному запуску работает лёгкий
`.github/workflows/pr.yml` с правом токена `contents: read` и действиями,
закреплёнными по SHA. Три параллельные задачи на пять минут каждая: формат,
типы и структура папок; ESLint (оба прохода) по файлам, изменённым в PR, и
орфография; модульные тесты пакетов core, detectors, report, history, dashboard
и viewer. Тяжёлые шаги остаются в `ci.yml` по ручному запуску и в pre-push:
Gitleaks, audit, OpenSpec, документация, сборка, покрытие и mutation. Остальные
workflow (`ci.yml`, `mutation.yml`, `codeql.yml`, `scorecard.yml`) по-прежнему
запускаются только вручную.

Дополнение 2026-12-21: отправка должна укладываться в минуту, а полный набор в хуке
шёл больше пяти минут, из них mutation — около трёх. При откате и отправке в `main`
pre-push запускает шаги `pnpm check:full` параллельно, без mutation и scale-smoke, тесты без
порогов покрытия, ESLint с кэшем. Всё это остаётся в ручном `pnpm check:full`,
обязательном перед слиянием.
