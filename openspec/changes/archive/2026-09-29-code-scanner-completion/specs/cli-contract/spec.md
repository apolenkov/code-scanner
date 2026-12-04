# Spec: cli-contract

## MODIFIED Requirements

### Requirement: Preflight

До сканирования MUST проверяться: наличие `gitleaks` и `pi` (для включённых
потоков), env `AGW_API_KEY`/`AGW_USER_ID` (agw), `LLM_API_KEY` (pi), доступность
endpoint `laya` (поток laya), валидность
slim-профиля, читаемость целевого git-репозитория. Режим `--pi-mode triage`
MUST требовать включённые и доступные потоки `pi` и `laya`; нарушение —
preflight error, скан не начинается. Ошибки MUST быть
понятными: указывать, какой инструмент установить или какую переменную
настроить.

#### Scenario: отсутствует gitleaks

- GIVEN gitleaks недоступен в PATH
- WHEN `code-scanner scan` с потоком oss
- THEN exit 2 и сообщение «install gitleaks (brew install gitleaks)».

#### Scenario: triage без laya отклонён

- GIVEN `code-scanner scan . --streams agw,pi --pi-mode triage`
- WHEN разбор аргументов и preflight
- THEN exit 2 с указанием, что `triage` требует потоки `pi` и `laya`.

### Requirement: Флаги

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss,laya`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--agw-concurrency`, `--no-cache`,
`--reveal`, `--no-fail`, `--pi-mode full|triage`. Неизвестный
флаг → exit 2 с usage. Встроенный default `--pi-mode` — `full`.

Встроенный default для `streams` MUST быть строго корпоративным набором
`agw,pi` — локальный `oss`, классификатор `laya` и объявленные
`customDetectors` включаются только явным выбором через
`--streams`/config `streams` (контракт `laya` — в спеке detector-laya).
Дополнительный LLM-судья отложен и не входит в текущий контракт; флаг
`--judge` не поддерживается.

#### Scenario: неизвестный флаг

- GIVEN `code-scanner scan . --bogus`
- WHEN разбор аргументов
- THEN exit 2 и usage в stderr.

#### Scenario: выбор режима pi

- GIVEN `code-scanner scan . --streams agw,pi,laya --pi-mode triage`
- WHEN разбор аргументов
- THEN режим `pi` — `triage`; без флага — `full`; `--pi-mode bogus` →
  exit 2 с usage.

### Requirement: Файл конфигурации

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned)
и флаг `--config <path>`; без флага файл MUST авто-обнаруживаться в корне
сканируемого репозитория. Поля: `schemaVersion`, `streams`, `concurrency`
(`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`,
`dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `fioTaskTimeoutMs`
(дедлайн задачи проверки ФИО в мс, по умолчанию 30_000), `out`,
`customDetectors` (см. спеку detector-custom), `laya` (объект настроек
потока `laya` — поля, диапазоны и defaults в спеке detector-laya), `pi`
(`modelRevision`, `routeFingerprint` — операторские пины развёртывания
Pi; оба поля обязательны вместе, формат — безопасный идентификатор пина),
`piMode` (`"full"` или `"triage"`, default `"full"`), `piTriageThreshold`
(0..1, кандидат 0.30 до итогов бенчмарка). Приоритет MUST быть:
CLI-флаг > config-файл > встроенный default. Неизвестные ключи, неверные типы
и значения вне диапазона (concurrency 1..128, maxFileBytes > 0,
fioTaskTimeoutMs > 0, piTriageThreshold вне 0..1) MUST давать
exit 2 с указанием ключа. Отсутствие файла — не ошибка (defaults).

#### Scenario: приоритет и валидация

- GIVEN `code-scanner.config.json` с `concurrency.pi=2`
- WHEN `code-scanner scan .` без `--pi-concurrency` — применяется 2; с
  `--pi-concurrency 6` — применяется 6; при ключе `"concurency"` (опечатка)
  или `concurrency.pi=0` — exit 2 с именем ключа.

#### Scenario: невалидные ключи режима

- GIVEN `code-scanner.config.json` с `piMode:"auto"` или
  `piTriageThreshold:1.5`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа `piMode`/`piTriageThreshold`.

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `laya`, `pi`, `piMode`, `piTriageThreshold`, `domainsFile`,
`namesFile`, `out`, `cache.dir`)
MUST игнорироваться, а проигнорированные ключи MUST перечисляться в
stderr-предупреждении. Эти ключи MUST применяться только из файла,
заданного явным `--config <path>`. Недоверенный конфиг MUST NOT
направлять данные сканера (смена endpoint'ов, custom http-детекторы) и
MUST NOT включать небезопасный удалённый HTTP — включая режим и порог
отбора `pi`, влияющие на то, какие файлы уходят в `pi`.

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `laya.url`, `out`,
  `domainsFile`, `cache.dir`, `piMode:"triage"` и `piTriageThreshold`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается, а режим `pi` остаётся
  `full`; те же ключи в файле, переданном через `--config`, применяются
  полностью.
