# Spec Delta

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `piBatch`, `piBatchMaxFiles`,
`piBatchMaxInputTokens`, `piWindowTokens`, `piThinking`, `piGate`,
`domainsFile`, `namesFile`, `out`,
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
включить, ни выключить, ни перенастроить.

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
piBatchMaxInputTokens > 0, piWindowTokens > 0, piGate.threshold 0..1,
piGate.timeoutMs > 0)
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
