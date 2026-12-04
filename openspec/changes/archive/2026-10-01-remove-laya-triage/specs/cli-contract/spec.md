# Spec: cli-contract

## REMOVED Requirements

### Requirement: Preflight

**Причина**: требование переписано без упоминаний удалённых `laya` и `triage` (ADR 0009); сценарии изменились, поэтому изменённая версия вводится под новым именем.
**Миграция**: заменено требованием «Предварительная проверка».

### Requirement: Флаги

**Причина**: требование переписано без упоминаний удалённых `laya` и `triage` (ADR 0009); сценарии изменились, поэтому изменённая версия вводится под новым именем.
**Миграция**: заменено требованием «Флаги командной строки».

### Requirement: Файл конфигурации

**Причина**: требование переписано без упоминаний удалённых `laya` и `triage` (ADR 0009); сценарии изменились, поэтому изменённая версия вводится под новым именем.
**Миграция**: заменено требованием «Файл конфигурации сканера».

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `domainsFile`, `namesFile`, `out`, `cache.dir`)
MUST игнорироваться, а проигнорированные ключи MUST перечисляться в
stderr-предупреждении. Эти ключи MUST применяться только из файла,
заданного явным `--config <path>`. Удалённые ключи `laya`, `piMode` и
`piTriageThreshold` в авто-обнаруженном файле MUST игнорироваться с тем же
предупреждением и MUST NOT давать ошибку: чужой репозиторий с устаревшим
конфигом остаётся сканируемым. Недоверенный конфиг MUST NOT направлять
данные сканера (смена endpoint'ов, custom http-детекторы) и MUST NOT
включать небезопасный удалённый HTTP.

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `out`,
  `domainsFile`, `cache.dir` и устаревшие `laya`, `piMode`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается; те же ключи в файле, переданном через `--config`, применяются
  полностью.

### Requirement: Доверие к `.env` в рабочем каталоге

`.env` из текущего каталога MAY загружаться до разбора аргументов, но
ключи, управляющие поведением инструмента или среды выполнения (`CODESCAN_*`,
`CODE_SCANNER_*`, `PI_CODING_AGENT_DIR`, `NO_PROXY`/`no_proxy`, `NODE_*` без
учёта регистра, например `NODE_TLS_REJECT_UNAUTHORIZED`), MUST
игнорироваться из файла с stderr-предупреждением: каталог может быть
чужим репозиторием. Уже экспортированные переменные MUST NOT
переопределяться файлом. `.env` MUST читаться только как обычный файл (символическая ссылка на
обычный файл допускается)
размером не больше 1 МиБ; именованный канал, устройство или слишком
большой файл MUST пропускаться как отсутствующий, и запуск MUST NOT
зависать.

#### Scenario: `.env` чужого репозитория не управляет сканером

- GIVEN репозиторий содержит `.env` с `CODESCAN_HISTORY_PATH` и
  `AGW_API_KEY`
- WHEN `code-scanner scan .` из корня репозитория
- THEN `CODESCAN_HISTORY_PATH` проигнорирован с предупреждением, а
  `AGW_API_KEY` применён, если не был экспортирован в shell.

#### Scenario: `.env` не отключает проверку TLS

- GIVEN репозиторий содержит `.env` с `NODE_TLS_REJECT_UNAUTHORIZED=0`
- WHEN `code-scanner scan .` из корня репозитория
- THEN ключ проигнорирован с предупреждением, а проверка сертификатов
  остаётся включённой.

#### Scenario: `.env` — именованный канал

- GIVEN в каталоге запуска `.env` — именованный канал без писателя
- WHEN `code-scanner --help`
- THEN справка выводится без ожидания, `.env` пропущен.

## ADDED Requirements

### Requirement: Предварительная проверка

До сканирования MUST проверяться: наличие `gitleaks` и `pi` (для включённых
потоков), env `AGW_API_KEY`/`AGW_USER_ID` (agw), `LLM_API_KEY` (pi), валидность
slim-профиля, читаемость целевого git-репозитория. Ошибки MUST быть
понятными: указывать, какой инструмент установить или какую переменную
настроить.

#### Scenario: отсутствует gitleaks

- GIVEN gitleaks недоступен в PATH
- WHEN `code-scanner scan` с потоком oss
- THEN exit 2 и сообщение «install gitleaks (brew install gitleaks)».

### Requirement: Флаги командной строки

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--agw-concurrency`, `--no-cache`,
`--reveal`, `--no-fail`. Неизвестный флаг → exit 2 с usage.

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

#### Scenario: неизвестный флаг

- GIVEN `code-scanner scan . --bogus`
- WHEN разбор аргументов
- THEN exit 2 и usage в stderr.

#### Scenario: удалённый режим отклонён явно

- GIVEN `code-scanner scan . --pi-mode triage` (так же `--pi-mode full`,
  `--pi-triage-threshold 0.3`)
- WHEN разбор аргументов
- THEN exit 2 и сообщение «`--pi-mode` removed (ADR 0009)»; общая справка о
  неизвестном флаге не выводится.

#### Scenario: удалённый поток отклонён явно

- GIVEN `code-scanner scan . --streams agw,pi,laya`
- WHEN разбор аргументов
- THEN exit 2 и сообщение, что поток `laya` удалён (ADR 0009); скан не
  начинается.

### Requirement: Файл конфигурации сканера

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned)
и флаг `--config <path>`; без флага файл MUST авто-обнаруживаться в корне
сканируемого репозитория. Поля: `schemaVersion`, `streams`, `concurrency`
(`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`,
`dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `fioTaskTimeoutMs`
(дедлайн задачи проверки ФИО в мс, по умолчанию 30_000), `out`,
`customDetectors` (см. спеку detector-custom), `pi` (`modelRevision`,
`routeFingerprint` — операторские пины развёртывания Pi; оба поля
обязательны вместе, формат — безопасный идентификатор пина). Приоритет
MUST быть: CLI-флаг > config-файл > встроенный default. Неизвестные ключи,
неверные типы и значения вне диапазона (concurrency 1..128, maxFileBytes > 0,
fioTaskTimeoutMs > 0) MUST давать exit 2 с указанием ключа. Удалённые
ключи `laya`, `piMode`, `piTriageThreshold` (ADR 0009) в файле, заданном
`--config`, MUST давать exit 2 с указанием ключа и словом «removed», а не
сообщение о неизвестном ключе. Отсутствие файла — не ошибка (defaults).

#### Scenario: приоритет и валидация

- GIVEN `code-scanner.config.json` с `concurrency.pi=2`
- WHEN `code-scanner scan .` без `--pi-concurrency` — применяется 2; с
  `--pi-concurrency 6` — применяется 6; при ключе `"concurency"` (опечатка)
  или `concurrency.pi=0` — exit 2 с именем ключа.

#### Scenario: удалённые ключи конфигурации

- GIVEN `--config` указывает на файл с `piMode:"full"`, `laya:{}` или
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа и словом «removed».
