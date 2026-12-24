# cli-contract-config Specification

## Purpose

Спека описывает файл конфигурации сканера: доверие к нему, ограниченное чтение и источники внутренних доменов. Выделена из `cli-contract`; общие требования области — там.

## Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого репозитория MUST считаться
недоверенным вводом: применяются только `schemaVersion`, `concurrency` и `cache.enabled`.

#### Scenario: конфиг из репозитория меняет только безопасные настройки

- GIVEN в сканируемом репозитории лежит `code-scanner.config.json` со `schemaVersion`,
  `concurrency`, `cache.enabled` и другими ключами
- WHEN запускается `scan` без `--config`
- THEN действуют только `schemaVersion`, `concurrency` и `cache.enabled`.

### Requirement: Прочие ключи недоверенного конфига

Все прочие ключи (`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`, `customDetectors`,
`pi`, `piBatch`, `piBatchMaxFiles`, `piBatchMaxInputTokens`, `piWindowTokens`, `piThinking`, `maskEdge`,
`domainsFile`, `namesFile`, `out`, `cache.dir`) MUST игнорироваться, а проигнорированные ключи
MUST перечисляться в stderr-предупреждении. Эти ключи MUST применяться только из файла, заданного
явным `--config <path>`.

#### Scenario: проигнорированные ключи названы в предупреждении

- GIVEN в `code-scanner.config.json` репозитория задан, например, `streams` или `out`
- WHEN запускается `scan` без `--config`
- THEN ключ не применяется и назван в stderr в строке `config warning: ignoring …`;
  тот же файл, переданный через `--config`, применяется целиком.

### Requirement: Удалённые ключи в недоверенном файле

Удалённые ключи `laya`, `piMode` и `piTriageThreshold` в авто-обнаруженном файле MUST
игнорироваться с тем же предупреждением и MUST NOT давать ошибку: чужой репозиторий с устаревшим
конфигом остаётся сканируемым. Недоверенный конфиг MUST NOT направлять данные сканера (смена
endpoint'ов, custom http-детекторы).

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `out`, `piBatch`,
  `domainsFile`, `cache.dir` и устаревшие `laya`, `piMode`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается;
  допустимые ключи в файле, переданном через `--config`, применяются
  полностью, а удалённые `laya`, `piMode` и `piTriageThreshold` в нём
  завершают команду кодом 2.

### Requirement: Запрет HTTP и режимов из недоверенного конфига

Недоверенный конфиг MUST NOT включать небезопасный удалённый HTTP и MUST NOT переключать режимы
проверки, влияющие на совместное представление файлов сервису — включённый по умолчанию пакетный
режим `pi` (`piBatch` и его границы), окно большого файла `pi` (`piWindowTokens`: шире окно — выше
риск перефразирования выдержек моделью) и уровень рассуждения `pi` (`piThinking`: слабее уровень —
выше риск пропуска) недоверенный файл не может ни включить, ни выключить, ни перенастроить.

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

### Requirement: Ширина маски в недоверенном конфиге

Ширину маски выдержек (`maskEdge`) недоверенный файл MUST NOT задавать: от неё зависят ключи
базовой линии, а при ширине 0 замена значения на другое той же длины остаётся подавленной.
Явный `--config` MUST применять `maskEdge`.

#### Scenario: недоверенный файл не задаёт ширину маски

- GIVEN в целевом репозитории `code-scanner.config.json` с `maskEdge: 0`
- WHEN `code-scanner scan .` без `--config`
- THEN ширина маски равна встроенному значению 2, ключ перечислен в
  stderr-предупреждении; тот же файл через `--config` применяет 0.

### Requirement: Источники внутренних доменов

Множество internal-domain MUST собираться объединением трёх источников: встроенный seed
(northwind.example, contoso.example, fabrikam.example) ∪ `--domains-file` ∪ домены, выведенные из
env `NO_PROXY`/`no_proxy` (системный список внутренних хостов — исходный интент). Из NO_PROXY MUST
браться только значения, похожие на домены/суффиксы (после нормализации `*.` и `.`-префиксов);
порты, wildcard `*` и IP-адреса MUST отбрасываться.

```text
Объединение дедуплицируется; результат виден в preflight-выводе (количество, не значения).
```

```text
Для потока `pi` список дополнительно передаётся модели подсказкой (спека detector-pi-agent-prompt «Настроенные внутренние домены в запросе Pi»); значения, не похожие на домен, отбрасываются, а список усекается до 50, о чём `scan` предупреждает в stderr числами без значений.
```

#### Scenario: NO_PROXY дополняет seed

- GIVEN `NO_PROXY=localhost,.corp.northwind.example,192.0.2.17:8080`
- WHEN резолв доменов
- THEN `corp.northwind.example` добавлен в seed; IP и localhost отброшены.

#### Scenario: предупреждение об отброшенных доменах

- GIVEN `--streams pi` и `--domains-file` со значением, не похожим на домен
- WHEN `scan` резолвит вход
- THEN в stderr есть предупреждение с числом отброшенных значений без самих значений.

### Requirement: Ограниченное чтение файла конфигурации

Файл конфигурации — найденный автоматически и заданный через
`--config <path>` — MUST читаться только как обычный файл, не являющийся
символической ссылкой, размером не больше 1 МиБ; иначе CLI MUST завершаться
с кодом 2. Чтение MUST NOT зависать на именованном канале, а текст ошибки
MUST NOT содержать содержимое файла.

#### Scenario: вместо конфига подставлен именованный канал

- GIVEN в целевом репозитории `code-scanner.config.json` — FIFO
- WHEN `code-scanner scan .`
- THEN скан не зависает и завершается с кодом 2, сообщение не содержит
  данных из канала.

### Requirement: Файл конфигурации сканера

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned) и флаг `--config
<path>`; без флага файл MUST авто-обнаруживаться в корне сканируемого репозитория.

```text
Поля: `schemaVersion`, `streams`, `concurrency` (`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`, `dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `piBatch` (boolean, пакетный режим Pi — включён по умолчанию, `false` отключает; только из `--config`), `piBatchMaxFiles` (целое 1..64, по умолчанию 5) и `piBatchMaxInputTokens` (целое > 0, по умолчанию 6 000) — границы пакета Pi, только из `--config`, `piWindowTokens` (целое > 0, по умолчанию 48 000 — окно оценочных токенов, сверх которого файл проверяется потоком `pi` по окнам; спека detector-pi-agent-windows; только из `--config`), `maskEdge` (целое 0, 1 или 2, по умолчанию 2 — число видимых символов с каждого края выдержки; спека finding-model; только из `--config`), `fioTaskTimeoutMs` (дедлайн задачи проверки ФИО в мс, по умолчанию 30_000), `out`, `customDetectors` (см. спеку detector-custom), `pi` (`modelRevision`, `routeFingerprint` — операторские пины развёртывания Pi; оба поля обязательны вместе, формат — безопасный идентификатор пина; либо `pinFromEndpoint` — только литерал `true`, закрепление по данным эндпоинта (спека detector-pi-agent-limits), несовместимо с двумя пинами).
```

Приоритет MUST быть: CLI-флаг > config-файл > встроенный default. Неизвестные ключи, неверные типы
и значения вне диапазона (concurrency 1..128, maxFileBytes > 0, fioTaskTimeoutMs > 0,
piBatchMaxInputTokens > 0, piWindowTokens > 0, maskEdge 0..2) MUST давать exit 2 с указанием ключа.

#### Scenario: приоритет и валидация

- GIVEN `code-scanner.config.json` с `concurrency.pi=2`
- WHEN `code-scanner scan .` без `--pi-concurrency` — применяется 2; с
  `--pi-concurrency 6` — применяется 6; при ключе `"concurency"` (опечатка)
  или `concurrency.pi=0` — exit 2 с именем ключа.
- THEN без флага применяется значение из config-файла, с флагом — значение флага, при невалидном ключе или значении — exit 2 с именем ключа.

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

### Requirement: Удалённые ключи в явном --config

Удалённые ключи `laya`, `piMode`, `piTriageThreshold` (ADR 0009) в файле, заданном `--config`,
MUST давать exit 2 с указанием ключа и словом «removed», а не сообщение о неизвестном ключе.
Отсутствие автоматически обнаруживаемого файла — не ошибка (defaults). Файл, явно заданный
`--config` и отсутствующий на диске, MUST давать пользователю CLI exit 2 с сообщением `config file
not found` до начала скана.

#### Scenario: удалённые ключи конфигурации

- GIVEN `--config` указывает на файл с `piMode:"full"`, `laya:{}` или
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа и словом «removed».

#### Scenario: секция удалённого гейта отклоняется

- GIVEN файл конфигурации с секцией `piGate`, переданный через `--config`
  или лежащий в проверяемом репозитории
- WHEN запуск сканирования
- THEN exit 2 с сообщением, называющим `piGate` неизвестным ключом; скан
  не начинается.

#### Scenario: явно заданного файла нет

- GIVEN `--config` указывает на отсутствующий файл
- WHEN `code-scanner scan .`
- THEN exit 2, в stderr `config file not found`, скан не начинается.
