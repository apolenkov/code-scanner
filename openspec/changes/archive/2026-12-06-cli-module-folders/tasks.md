# Задачи

- [x] Перенести файлы с префиксами `ui-`, `central-` и `pi-` в папки `ui/`, `central/` и `pi/` скриптом и пересчитать относительные импорты. Проверить `pnpm typecheck`, `pnpm lint`, `pnpm build`, smoke собранного CLI и тесты `apps/cli` и `tools`.
- [x] Добавить зону `import-x/no-restricted-paths` для `central/` и `pi/`. Проверить, что импорт `../ui/dto.js` из `pi/` блокируется.
- [x] Обновить пути в `knip.json`, документации, комментариях и требовании `dashboard-history`.
- [x] Запретить относительный встроенный тип `import("…")` и `import … = require()` в `central/` и `pi/`, добавить регрессионные тесты границы в `tools/docs-diagrams/eslint-stream-policy.test.ts`.
- [x] Очищать `apps/cli/dist` перед сборкой CLI.
