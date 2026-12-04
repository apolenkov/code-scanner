## ADDED Requirements

### Requirement: Версия и самодостаточная сборка

`code-scanner --version` MUST печатать версию пакета CLI и завершаться с
кодом 0. Сборка CLI MUST выполняться после сборки дашборда и просмотрщика и
включать их копии в `dist`; отсутствие собранного интерфейса MUST завершать
сборку CLI ошибкой, а не пропуском.

#### Scenario: печать версии

- GIVEN собранный CLI
- WHEN `code-scanner --version`
- THEN в stdout версия из `package.json` CLI и exit 0.

#### Scenario: сборка без интерфейса

- GIVEN дашборд не собран
- WHEN шаг копирования дашборда при сборке CLI
- THEN сборка завершается ошибкой с указанием собрать `@codescan/dashboard`.
