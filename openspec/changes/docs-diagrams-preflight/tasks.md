## 1. Контракт

- [x] 1.1 Записать требование в OpenSpec до кода.

## 2. Проверка

- [x] 2.1 `tools/docs-diagrams/docs-diagrams.test.ts`: браузер есть, браузера нет, ключ `--check`, ошибка отрисовки, путь к каталогу вместо файла, переменная `PUPPETEER_EXECUTABLE_PATH` с неверным путем, временный каталог удален.

## 3. Правки

- [x] 3.1 `tools/docs-diagrams.ts` и скрипт `docs:diagrams`.
- [x] 3.2 Первая проверка pre-push в `lefthook.yml`.
- [x] 3.3 `CONTRIBUTING.md` и комментарий в `pnpm-workspace.yaml`: команда установки браузера.

## 4. Приемка

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`, `pnpm repo:lint`, тесты `tools` проходят.
- [x] 4.2 Без браузера `pnpm docs:diagrams` печатает сообщение и выходит с кодом 1, с браузером рисует диаграммы.
- [x] 4.3 Документы обновлены: `CONTRIBUTING.md`, комментарий в `pnpm-workspace.yaml`.
