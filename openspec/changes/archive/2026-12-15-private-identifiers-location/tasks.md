## 1. Контракт

- [x] 1.1 Записать требование в OpenSpec до кода.

## 2. Реализация

- [x] 2.1 Вынести чтение, разбор, решение о пропуске и поиск совпадений в чистую функцию `tools/release-archive/private-identifiers/private-identifiers.ts`.
- [x] 2.2 `tools/release-archive/stop-list.test.ts`: путь из `CODESCAN_PRIVATE_IDENTIFIERS` или `~/.config/code-scanner/private-identifiers.json`, пропуск с причиной, отказ при `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1`, отказ на битом и пустом списке, вывод пути и номера без имени.
- [x] 2.3 `lefthook.yml`: выставлять `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1` только при наличии каталога `~/.config/code-scanner`.
- [x] 2.4 Убрать путь внутри репозитория из `.gitattributes` и `openspec/changes/tooling-rule/design.md`.
- [x] 2.5 Тесты на выдуманных именах и временных каталогах: нет файла, нет файла с требованием, битый, пустой, совпадение, чисто.

## 3. Документы и приемка

- [x] 3.1 `CONTRIBUTING.md`: короткая запись для участников.
- [x] 3.2 `pnpm check`, `pnpm spec:check`, `pnpm repo:lint`, `pnpm build` проходят.
