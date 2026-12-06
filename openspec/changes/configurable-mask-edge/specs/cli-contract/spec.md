## ADDED Requirements

### Requirement: Ширина маски выдержек

`code-scanner scan` MUST принимать флаг `--mask-edge <n>`, а файл
конфигурации MUST принимать ключ `maskEdge`: число видимых символов выдержки с
каждого края (спека finding-model, "Маскирование excerpt"). Допустимы целые 0,
1 и 2; по умолчанию 2, то есть прежнее поведение. Любое другое значение
(отрицательное, дробное, 3 и больше, не число) MUST давать exit 2 с именем
флага или ключа. Приоритет MUST быть прежним: CLI-флаг, затем config-файл, затем
встроенный default.

`maskEdge` MUST применяться только из файла, заданного явным `--config`, в
том числе из `ui --config`. Авто-обнаруженный файл в сканируемом репозитории
MUST его игнорировать с тем же stderr-предупреждением, что и прочие
привилегированные ключи. Запрос дашборда из браузера MUST NOT его принимать.

Ширина MUST действовать на выдержки отчета, истории и кэша. Она MUST действовать
и на артефакты, которые при `--reveal` маскируют сырое значение заново: план
исправления, запрос на исправление, SARIF и ключи базовой линии.

Ширина, отличная от 2, MUST входить в хеш конфигурации потоков и отпечаток
возобновления: прогон не берет из кэша и не возобновляет находки другой
ширины. Ширина 2 MUST NOT менять ни один хеш, поэтому ключи кэша и отпечатки
прежних прогонов остаются валидными. `summary.json`, формат отчета и схема
истории по умолчанию MUST NOT меняться.

#### Scenario: флаг задает ширину

- GIVEN репозиторий с токеном из 24 символов
- WHEN `code-scanner scan . --mask-edge 0`
- THEN excerpt находки в `findings.json` равен `… [24]`, а без флага остается
  прежним `su…ue [24]`; остальные поля отчета и `summary.json` те же.

#### Scenario: приоритет

- GIVEN доверенный `--config` с `maskEdge: 1`
- WHEN `scan . --config c.json`, то применяется 1; с `--mask-edge 0` применяется
  0; без флага и ключа применяется 2.

#### Scenario: недопустимое значение

- GIVEN `--mask-edge 3`, `--mask-edge -1`, `--mask-edge 1.5` или
  `--mask-edge abc`; либо `--config` с `maskEdge: 3` или `"1"`
- WHEN разбор аргументов или конфигурации
- THEN exit 2 с именем `--mask-edge` или `maskEdge`, скан не начинается.

#### Scenario: репозиторий не меняет ширину

- GIVEN в целевом репозитории `code-scanner.config.json` с `maskEdge: 1`
- WHEN `code-scanner scan .` без `--config`
- THEN ширина остается 2, `maskEdge` перечислен в stderr-предупреждении; тот же
  файл через `--config` применяет 1.

#### Scenario: кэш не смешивает ширины

- GIVEN прогон с шириной 2 заполнил кэш
- WHEN повторный прогон того же репозитория с `--mask-edge 0`
- THEN выдержки новой ширины (`… [N]`), находки старой ширины из кэша не
  берутся; прогон с шириной 2 после этого снова использует прежний кэш.

#### Scenario: отпечатки прежних прогонов не меняются

- GIVEN конфигурация без `maskEdge` или с `maskEdge: 2`
- WHEN считаются хеш конфигурации потоков и отпечаток запроса
- THEN значения те же, что до появления настройки.

#### Scenario: перемаскирование при --reveal

- GIVEN `scan . --reveal --mask-edge 0`
- WHEN записан отчет
- THEN `findings.json` хранит сырое значение, а план исправления, запрос на
  исправление и SARIF несут `… [N]` без символов значения.

### Requirement: Базовая линия и ширина маски

Ключ базовой линии MUST считаться от выдержки в ширине маски прогона. Под
`--reveal` сырое значение маскируется той же шириной до расчета ключа, поэтому
ключи совпадают с обычным прогоном той же ширины.

Ключ находки со значением длиннее 8 символов, записанный при одной ширине, MUST
NOT совпадать с ключом при другой ширине. Значение до 8 символов маскируется в
`…` при любой ширине, поэтому его ключ от ширины не зависит. Если не совпал ни
один ключ базы, при этом находки есть, действует прежнее предупреждение
"0 of N baseline keys matched"; при ширине прогона не 2 CLI MUST добавить к нему
строку с названием `--mask-edge`. Предупреждение при ширине 2 MUST остаться
прежним. При ширине 0 ключ MUST отличать вид находки, путь и длину значения
(для значений длиннее 8 символов).

#### Scenario: одна ширина

- GIVEN база записана при `--mask-edge 0`
- WHEN `scan --baseline base.json --mask-edge 0`, в том числе с `--reveal`
- THEN принятые находки подавлены.

#### Scenario: другая ширина

- GIVEN база записана при ширине 2, значения находок длиннее 8 символов
- WHEN `scan --baseline base.json --mask-edge 0` при тех же находках
- THEN ни одна не подавлена, код выхода 1, в stderr предупреждение "0 of N
  baseline keys matched" и строка про `--mask-edge`.

#### Scenario: короткое значение не зависит от ширины

- GIVEN база записана при ширине 2 с двумя находками: значение из 5 символов
  в файле A и значение из 24 символов в файле B
- WHEN `scan --baseline base.json --mask-edge 0`
- THEN находка в A подавлена, находка в B нет, код выхода 1, предупреждения
  "0 of N baseline keys matched" нет, потому что совпал один ключ.

#### Scenario: значения разной длины при ширине 0

- GIVEN база принимает одну находку вида X в файле F с токеном из 24 символов
- WHEN в F находка заменена токеном из 30 символов и `scan --baseline` при ширине 0
- THEN находка не подавлена: ключ различает длину.

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `piBatch`, `piBatchMaxFiles`,
`piBatchMaxInputTokens`, `piWindowTokens`, `piThinking`, `piGate`,
`maskEdge`, `domainsFile`, `namesFile`, `out`,
`cache.dir`) MUST игнорироваться, а проигнорированные ключи MUST
перечисляться в stderr-предупреждении. Эти ключи MUST применяться только из
файла, заданного явным `--config <path>`. Удалённые ключи `laya`, `piMode`
и `piTriageThreshold` в авто-обнаруженном файле MUST игнорироваться с тем
же предупреждением и MUST NOT давать ошибку: чужой репозиторий с
устаревшим конфигом остаётся сканируемым. Недоверенный конфиг MUST NOT
направлять данные сканера (смена endpoint'ов, custom http-детекторы, адрес
гейта-классификатора), MUST NOT включать небезопасный удалённый HTTP и
MUST NOT переключать режимы проверки, влияющие на совместное представление
файлов сервису — включённый по умолчанию пакетный режим `pi` (`piBatch` и
его границы), окно большого файла `pi` (`piWindowTokens`: шире окно —
выше риск перефразирования выдержек моделью), уровень рассуждения `pi`
(`piThinking`: слабее уровень — выше
риск пропуска) и гейт-классификатор (`piGate`) недоверенный файл не может ни
включить, ни выключить, ни перенастроить. Ширину маски выдержек (`maskEdge`)
недоверенный файл тоже не задает: от нее зависят ключи базовой линии, а при
ширине 0 замена значения на другое той же длины остается подавленной.

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `out`, `piBatch`, `piGate`,
  `domainsFile`, `cache.dir` и устаревшие `laya`, `piMode`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается и гейт не включается;
  допустимые ключи в файле, переданном через `--config`, применяются
  полностью, а удалённые `laya`, `piMode` и `piTriageThreshold` в нём
  завершают команду кодом 2.

#### Scenario: недоверенный файл не выключает пакетный режим

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piBatch:false` (и/или переназначенными `piBatchMaxFiles`,
  `piBatchMaxInputTokens`)
- WHEN `code-scanner scan .` без `--config`
- THEN режим и границы разрешаются по встроенным значениям и доверенным
  источникам — пакетный режим остаётся включённым с границами по
  умолчанию, ключи перечислены в stderr-предупреждении.

#### Scenario: недоверенный файл не расширяет окно pi

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piWindowTokens: 200000`
- WHEN `code-scanner scan .` без `--config`
- THEN окно разрешается по встроенному умолчанию, ключ перечислен в
  stderr-предупреждении; тот же файл через `--config` применяет значение.

#### Scenario: репозиторий не включает гейт

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piGate.url`
- WHEN `code-scanner scan .` без `--config`
- THEN гейт выключен, адрес не используется, `piGate` перечислен в
  stderr-предупреждении; тот же файл через `--config` применяет гейт.

### Requirement: Файл конфигурации сканера

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned)
и флаг `--config <path>`; без флага файл MUST авто-обнаруживаться в корне
сканируемого репозитория. Поля: `schemaVersion`, `streams`, `concurrency`
(`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`,
`dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `piBatch` (boolean,
пакетный режим Pi — включён по умолчанию, `false` отключает; только из
`--config`), `piBatchMaxFiles` (целое
1..64, по умолчанию 5) и `piBatchMaxInputTokens` (целое > 0, по
умолчанию 6 000) — границы пакета Pi, только из `--config`,
`piWindowTokens` (целое > 0, по умолчанию 48 000 — окно оценочных токенов,
сверх которого файл проверяется потоком `pi` по окнам; спека
detector-pi-agent; только из `--config`),
`maskEdge` (целое 0, 1 или 2, по умолчанию 2 — число видимых символов с
каждого края выдержки; спека finding-model; только из `--config`),
`piGate` (`false` — явный отказ от гейта при неявном адресе;
иначе объект: `url` — строка, `model` — строка, по умолчанию `kev-latest`,
`threshold` — дробное 0..1, по умолчанию 0,2, `timeoutMs` — целое > 0, по
умолчанию 30 000, `modelRevision` и `routeFingerprint` — пин
развёртывания, оба поля обязательны вместе, формат — безопасный
идентификатор пина; только из `--config`),
`fioTaskTimeoutMs` (дедлайн задачи проверки ФИО в мс, по умолчанию
30_000), `out`, `customDetectors` (см. спеку detector-custom), `pi`
(`modelRevision`, `routeFingerprint` — операторские пины развёртывания
Pi; оба поля обязательны вместе, формат — безопасный идентификатор
пина; либо `pinFromEndpoint` — только литерал `true`, закрепление по данным
эндпоинта (спека detector-pi-agent), несовместимо с двумя пинами). Приоритет MUST быть: CLI-флаг > config-файл > встроенный default;
для адреса гейта — CLI-флаг > `CODE_SCANNER_PI_GATE_URL` > config-файл;
для пина гейта — config-файл > пара `CODE_SCANNER_PI_GATE_REVISION` +
`CODE_SCANNER_PI_GATE_ROUTE`.
Неизвестные ключи, неверные типы и значения вне диапазона
(concurrency 1..128, maxFileBytes > 0, fioTaskTimeoutMs > 0,
piBatchMaxInputTokens > 0, piWindowTokens > 0, maskEdge 0..2,
piGate.threshold 0..1, piGate.timeoutMs > 0)
MUST давать
exit 2 с указанием ключа. Удалённые ключи `laya`, `piMode`,
`piTriageThreshold` (ADR 0009) в файле, заданном `--config`, MUST давать
exit 2 с указанием ключа и словом «removed», а не сообщение о
неизвестном ключе. Отсутствие файла — не ошибка (defaults).

#### Scenario: приоритет и валидация

- GIVEN `code-scanner.config.json` с `concurrency.pi=2`
- WHEN `code-scanner scan .` без `--pi-concurrency` — применяется 2; с
  `--pi-concurrency 6` — применяется 6; при ключе `"concurency"` (опечатка)
  или `concurrency.pi=0` — exit 2 с именем ключа.

#### Scenario: пакетные границы валидируются

- GIVEN `--config` указывает на файл с `piBatch:false`,
  `piBatchMaxFiles:0` или `piBatchMaxInputTokens:"x"`
- WHEN `code-scanner scan .`
- THEN `piBatch:false` выключает режим (прежняя пофайловая
  идентичность); при значениях границ вне диапазона или неверного типа —
  exit 2 с именем ключа.

#### Scenario: окно pi валидируется

- GIVEN `--config` указывает на файл с `piWindowTokens:0` или
  `piWindowTokens:"x"`
- WHEN `code-scanner scan .`
- THEN exit 2 с именем ключа `piWindowTokens`; значение `30000`
  применяется и входит в `configHash`.

#### Scenario: ширина маски валидируется

- GIVEN `--config` указывает на файл с `maskEdge:3`, `maskEdge:-1`,
  `maskEdge:1.5` или `maskEdge:"1"`
- WHEN `code-scanner scan .`
- THEN exit 2 с именем ключа `maskEdge`; значения 0, 1 и 2 применяются.

#### Scenario: настройки гейта валидируются

- GIVEN `--config` указывает на файл с `piGate:{url:"http://gate.example"}`,
  `piGate:{threshold:1.5}` или `piGate:{timeoutMs:0}`
- WHEN `code-scanner scan .`
- THEN exit 2 с именем ключа и причиной: незащищённый удалённый адрес,
  порог вне 0..1, неположительный таймаут.

#### Scenario: пин гейта парный

- GIVEN `--config` указывает на файл с `piGate:{url, modelRevision}`
  без `routeFingerprint` (или наоборот)
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием, что оба поля пина обязательны вместе.

#### Scenario: отказ от гейта через конфиг

- GIVEN `--config` указывает на файл с `piGate:false` при
  `CODE_SCANNER_PI_GATE_URL` в окружении
- WHEN `code-scanner scan .`
- THEN env-адрес подавлен, гейт выключен, идентичность прогона прежняя.

#### Scenario: удалённые ключи конфигурации

- GIVEN `--config` указывает на файл с `piMode:"full"`, `laya:{}` или
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа и словом «removed».
