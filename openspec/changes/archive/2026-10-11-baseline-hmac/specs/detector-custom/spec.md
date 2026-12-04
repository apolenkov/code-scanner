## MODIFIED Requirements

### Requirement: Пользовательский детектор объявляется в конфигурации

Пользовательская проверка MUST подключаться без изменения кода: секция
`customDetectors` в `code-scanner.config.json` объявляет детектор вида
`command` или `http`; общий адаптер
`packages/detectors/src/custom/` реализует порт `Detector` и возвращает
`RawFindingInput` — нормализация, маскирование, атрибуция, fusion и кэш
MUST работать для него без дополнительной проводки. Это необязательное
расширение дополняет готовые потоки `agw`, `pi` и `oss` и не включено
по умолчанию.

Поля объявления: `id` (уникальный, становится `DetectorId`/`--streams`
значением), `kind: "command" | "http"`, адрес endpoint либо command и args,
`headersEnv` (имя заголовка → имя переменной окружения; сами значения
секретов MUST NOT храниться в конфиге; имя переменной с префиксом
`CODESCAN_` или `CODE_SCANNER_` без учёта регистра MUST отклоняться ошибкой
конфигурации «headersEnv must not reference <NAME>» с кодом 2: такие
переменные принадлежат самому инструменту, например `CODESCAN_BASELINE_KEY`), `kindMap` (тип ответа →
`FindingKind`, `*` — значение по умолчанию), `concurrency` (1..128),
`timeoutMs`.

#### Scenario: пользовательский HTTP-детектор подключён через конфиг

- GIVEN в `customDetectors` объявлен HTTP-детектор с `id` и `kindMap`, а его
  `id` указан в `--streams`
- WHEN прогон
- THEN адаптер вызывает настроенный endpoint для каждого файла, ответ
  преобразуется в `RawFindingInput`, а находки объединяются с остальными и
  получают атрибуцию этого детектора.

#### Scenario: headersEnv ссылается на переменную инструмента

- GIVEN `headersEnv` содержит `CODESCAN_BASELINE_KEY` (или `code_scanner_x`)
- WHEN `scan` читает конфигурацию
- THEN код выхода 2, сообщение «headersEnv must not reference CODESCAN_BASELINE_KEY», детектор не запускается.
