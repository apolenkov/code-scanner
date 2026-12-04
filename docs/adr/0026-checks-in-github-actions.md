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
