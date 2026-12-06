## ADDED Requirements

### Requirement: Граница папок CLI

Модули `apps/cli/src/central` и `apps/cli/src/pi`, кроме тестов, MUST NOT импортировать модули сервера дашборда из `apps/cli/src/ui`. ESLint MUST блокировать такой импорт независимо от способа записи пути, включая относительный `import("…")` в типе и `import … = require()`.

#### Scenario: Импорт сервера дашборда из pi

- **WHEN** модуль `apps/cli/src/pi` импортирует `../ui/dto.js`
- **THEN** ESLint сообщает ошибку `import-x/no-restricted-paths`

#### Scenario: Встроенный тип из сервера дашборда

- **WHEN** модуль `apps/cli/src/central` объявляет тип через `import("../ui/dto.js")`
- **THEN** ESLint сообщает ошибку `no-restricted-syntax`
