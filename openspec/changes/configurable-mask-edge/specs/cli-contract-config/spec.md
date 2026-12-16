## MODIFIED Requirements

### Requirement: Прочие ключи недоверенного конфига

Все прочие ключи (`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`, `customDetectors`,
`pi`, `piBatch`, `piBatchMaxFiles`, `piBatchMaxInputTokens`, `piWindowTokens`, `piThinking`, `maskEdge`,
`domainsFile`, `namesFile`, `out`, `cache.dir`) MUST игнорироваться, а проигнорированные ключи
MUST перечисляться в stderr-предупреждении. Эти ключи MUST применяться только из файла, заданного
явным `--config <path>`.

#### Scenario: проверка

- WHEN выполняется действие
- THEN Все прочие ключи (`streams`, `maxFileBytes`, `piMaxFiles`,…

### Requirement: Запрет HTTP и режимов из недоверенного конфига

Недоверенный конфиг MUST NOT включать небезопасный удалённый HTTP и MUST NOT переключать режимы
проверки, влияющие на совместное представление файлов сервису — включённый по умолчанию пакетный
режим `pi` (`piBatch` и его границы), окно большого файла `pi` (`piWindowTokens`: шире окно — выше
риск перефразирования выдержек моделью) и уровень рассуждения `pi` (`piThinking`: слабее уровень —
выше риск пропуска) недоверенный файл не может ни включить, ни выключить, ни перенастроить. Ширину маски выдержек (`maskEdge`) недоверенный файл тоже не задает: от нее зависят ключи базовой линии, а при ширине 0 замена значения на другое той же длины остается подавленной.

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

### Requirement: Файл конфигурации сканера

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned) и флаг `--config
<path>`; без флага файл MUST авто-обнаруживаться в корне сканируемого репозитория.

```text
Поля: `schemaVersion`, `streams`, `concurrency` (`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`, `dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `piBatch` (boolean, пакетный режим Pi — включён по умолчанию, `false` отключает; только из `--config`), `piBatchMaxFiles` (целое 1..64, по умолчанию 5) и `piBatchMaxInputTokens` (целое > 0, по умолчанию 6 000) — границы пакета Pi, только из `--config`, `piWindowTokens` (целое > 0, по умолчанию 48 000 — окно оценочных токенов, сверх которого файл проверяется потоком `pi` по окнам; спека detector-pi-agent; только из `--config`), `maskEdge` (целое 0, 1 или 2, по умолчанию 2 — число видимых символов с каждого края выдержки; спека finding-model; только из `--config`), `fioTaskTimeoutMs` (дедлайн задачи проверки ФИО в мс, по умолчанию 30_000), `out`, `customDetectors` (см. спеку detector-custom), `pi` (`modelRevision`, `routeFingerprint` — операторские пины развёртывания Pi; оба поля обязательны вместе, формат — безопасный идентификатор пина; либо `pinFromEndpoint` — только литерал `true`, закрепление по данным эндпоинта (спека detector-pi-agent-limits), несовместимо с двумя пинами).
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
