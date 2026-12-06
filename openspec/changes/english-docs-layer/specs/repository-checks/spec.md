## ADDED Requirements

### Requirement: Слой документации на английском

Каталог `docs/en/` MUST содержать английские документы `README.md` (указатель), `usage.md`, `architecture.md`, `security.md` и `decisions.md`. Каждый из них MUST ссылаться на русский источник, который остается нормативным.

#### Scenario: читатель без русского языка

- WHEN читатель открывает `docs/en/README.md`
- THEN он видит перечень английских документов и для каждого путь русского источника.

### Requirement: Язык английских документов

`pnpm lang:check` MUST считать ошибкой кириллицу в `docs/en/**/*.md`, включая подкаталоги, вне блоков и фрагментов кода и MUST NOT требовать от этих файлов русской прозы. `pnpm docs:stale` и `pnpm docs:audit` MUST просматривать `docs/en/`.

#### Scenario: кириллица в английском документе

- GIVEN в `docs/en/usage.md` вне блока кода появилось русское слово
- WHEN запущен `pnpm lang:check`
- THEN проверка завершается ошибкой с путем и номером строки.

### Requirement: Полнота английского слоя

Проверка `tools/docs-en.ts` в `pnpm repo:lint` MUST завершаться ошибкой, если `docs/en/decisions.md` не называет файл из `docs/adr/` или `docs/en/usage.md` не называет флаг текста справки CLI.

#### Scenario: новое решение без строки в перечне

- GIVEN в `docs/adr/` добавлен файл `0028-example.md`, а `docs/en/decisions.md` его не называет
- WHEN запущен `pnpm repo:lint`
- THEN проверка `tools/docs-en.ts` завершается ошибкой с именем файла.

#### Scenario: новый флаг без описания

- GIVEN в тексте справки CLI появился флаг `--example`, а `docs/en/usage.md` его не называет
- WHEN запущен `pnpm repo:lint`
- THEN проверка `tools/docs-en.ts` завершается ошибкой с именем флага.
