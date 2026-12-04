# Spec: cli-contract

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `piBatch`, `piBatchMaxFiles`,
`piBatchMaxInputTokens`, `domainsFile`, `namesFile`, `out`, `cache.dir`)
MUST игнорироваться, а проигнорированные ключи MUST перечисляться в
stderr-предупреждении. Эти ключи MUST применяться только из файла,
заданного явным `--config <path>`. Удалённые ключи `laya`, `piMode` и
`piTriageThreshold` в авто-обнаруженном файле MUST игнорироваться с тем же
предупреждением и MUST NOT давать ошибку: чужой репозиторий с устаревшим
конфигом остаётся сканируемым. Недоверенный конфиг MUST NOT направлять
данные сканера (смена endpoint'ов, custom http-детекторы), MUST NOT
включать небезопасный удалённый HTTP и MUST NOT переключать режимы
проверки, влияющие на совместное представление файлов сервису — включённый
по умолчанию пакетный режим `pi` (`piBatch` и его границы) недоверенный
файл не может ни включить, ни выключить, ни перенастроить.

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `out`, `piBatch`,
  `domainsFile`, `cache.dir` и устаревшие `laya`, `piMode`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается; допустимые ключи в файле,
  переданном через `--config`, применяются полностью, а удалённые `laya`,
  `piMode` и `piTriageThreshold` в нём завершают команду кодом 2.

#### Scenario: недоверенный файл не выключает пакетный режим

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piBatch:false` (и/или переназначенными `piBatchMaxFiles`,
  `piBatchMaxInputTokens`)
- WHEN `code-scanner scan .` без `--config`
- THEN режим и границы разрешаются по встроенным значениям и доверенным
  источникам — пакетный режим остаётся включённым с границами по
  умолчанию, ключи перечислены в stderr-предупреждении.

### Requirement: Флаги командной строки

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--pi-batch`, `--no-pi-batch`,
`--agw-concurrency`, `--no-cache`, `--reveal`, `--no-fail`. Неизвестный
флаг → exit 2 с usage.

Удалённые флаги и потоки (ADR 0009) MUST отклоняться отдельной ошибкой, а
не общей справкой о неизвестном флаге: `--pi-mode` и
`--pi-triage-threshold` с любым значением, а также `laya` в списке
`--streams` → exit 2 и сообщение, что флаг или поток удалён, с именем и
ссылкой на ADR 0009. Молчаливое игнорирование MUST NOT применяться:
запуск, который просил выборочный режим или классификатор, не должен
выглядеть как обычный полный прогон.

Встроенный default для `streams` MUST быть строго корпоративным набором
`agw,pi` — локальный `oss` и объявленные `customDetectors` включаются
только явным выбором через `--streams`/config `streams`. Дополнительный
LLM-судья отложен и не входит в текущий контракт; флаг `--judge` не
поддерживается.

Пакетный режим `pi` включён по умолчанию. `--pi-batch` MUST быть булевым
флагом без значения и приниматься как явное включение без смены поведения;
`--no-pi-batch` MUST быть булевым флагом без значения и выключать режим
(пофайловые обращения `pi` и прежняя идентичность детектора). Пара
`--pi-batch` + `--no-pi-batch` MUST отклоняться ошибкой использования —
exit 2 с сообщением о взаимоисключающих флагах. При отсутствии потока
`pi` в выбранных потоках оба флага инертны для скана, но конфликт пары
MUST отклоняться до проверки набора потоков.

#### Scenario: неизвестный флаг

- GIVEN `code-scanner scan . --bogus`
- WHEN разбор аргументов
- THEN exit 2 и usage в stderr.

#### Scenario: удалённый режим отклонён явно

- GIVEN `code-scanner scan . --pi-mode triage` (то же для `--pi-mode full`
  и `--pi-triage-threshold 0.3`)
- WHEN разбор аргументов
- THEN exit 2 и сообщение «`--pi-mode` was removed (ADR 0009)»; общая справка о
  неизвестном флаге не выводится.

#### Scenario: удалённый поток отклонён явно

- GIVEN `code-scanner scan . --streams agw,pi,laya`
- WHEN разбор аргументов
- THEN exit 2 и сообщение, что поток `laya` удалён (ADR 0009); скан не
  начинается.

#### Scenario: пакетный режим включается флагом

- GIVEN `code-scanner scan .` без флагов режима и без доверенного
  `piBatch` (пакетный режим включён по умолчанию) или с явным
  `--pi-batch`
- WHEN собраны детекторы
- THEN детектор `pi` объявляет `batching` и версию
  `pi@0.7.0:<modelId>+batch`; явный флаг не меняет поведения.

#### Scenario: отказ от пакетного режима

- GIVEN `code-scanner scan . --no-pi-batch`
- WHEN собраны детекторы
- THEN версия `pi` без суффикса и `batching` отсутствует: идентичность
  прежнего пофайлового режима; тот же отказ даёт `piBatch:false` в
  доверенном `--config`.

#### Scenario: конфликт флагов пакетного режима

- GIVEN `code-scanner scan . --pi-batch --no-pi-batch`
- WHEN разбор аргументов
- THEN exit 2 и сообщение о взаимоисключающих флагах; скан не начинается.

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
`fioTaskTimeoutMs` (дедлайн задачи проверки ФИО в мс, по умолчанию
30_000), `out`, `customDetectors` (см. спеку detector-custom), `pi`
(`modelRevision`, `routeFingerprint` — операторские пины развёртывания
Pi; оба поля обязательны вместе, формат — безопасный идентификатор
пина). Приоритет MUST быть: CLI-флаг > config-файл > встроенный default.
Неизвестные ключи, неверные типы и значения вне диапазона
(concurrency 1..128, maxFileBytes > 0, fioTaskTimeoutMs > 0,
piBatchMaxInputTokens > 0) MUST давать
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

#### Scenario: удалённые ключи конфигурации

- GIVEN `--config` указывает на файл с `piMode:"full"`, `laya:{}` или
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа и словом «removed».
