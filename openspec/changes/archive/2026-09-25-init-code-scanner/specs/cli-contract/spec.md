# Spec: cli-contract

## ADDED Requirements

### Requirement: Команды и exit-коды

CLI MUST предоставлять `code-scanner scan <path>` — прогон; и
`code-scanner serve <report-dir>` — просмотр отчёта. Exit-коды scan MUST быть:
`0` — находок нет; `1` — находки есть;
`2` — инфраструктурная ошибка; `--no-fail` превращает `1` в `0`. Любой
недоступный детектор при явно включённом потоке → preflight error (exit 2),
не молчаливый skip. Код `0` означает, что детекторы не вернули находок; он
не подтверждает полноту проверки. Ошибки и пропуски по отдельным файлам
указываются в отчёте и `summary.json`.

#### Scenario: находки → exit 1

- GIVEN прогон с ≥1 находкой
- WHEN завершение
- THEN exit code 1; с `--no-fail` → 0.

### Requirement: Preflight

До сканирования MUST проверяться: наличие `gitleaks` и `pi` (для включённых
потоков), env `AGW_API_KEY`/`AGW_USER_ID` (agw), `LLM_API_KEY` (pi), валидность
slim-профиля, читаемость целевого git-репозитория. Ошибки MUST быть
понятными: указывать, какой инструмент установить или какую переменную
настроить.

#### Scenario: отсутствует gitleaks

- GIVEN gitleaks недоступен в PATH
- WHEN `code-scanner scan` с потоком oss
- THEN exit 2 и сообщение «install gitleaks (brew install gitleaks)».

### Requirement: Флаги

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss,laya`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--agw-concurrency`, `--no-cache`,
`--reveal`, `--no-fail`. Неизвестный
флаг → exit 2 с usage.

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

### Requirement: Файл конфигурации

CLI MUST поддерживать `code-scanner.config.json` (строгий JSON, schema-versioned)
и флаг `--config <path>`; без флага файл MUST авто-обнаруживаться в корне
сканируемого репозитория. Поля: `schemaVersion`, `streams`, `concurrency`
(`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`,
`dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `fioTaskTimeoutMs`
(дедлайн задачи проверки ФИО в мс, по умолчанию 30_000), `out`,
`customDetectors` (см. спеку detector-custom), `laya` (объект настроек
потока `laya` — поля, диапазоны и defaults в спеке detector-laya). Приоритет MUST быть:
CLI-флаг > config-файл > встроенный default. Неизвестные ключи, неверные типы
и значения вне диапазона (concurrency 1..128, maxFileBytes > 0,
fioTaskTimeoutMs > 0) MUST давать
exit 2 с указанием ключа. Отсутствие файла — не ошибка (defaults).

#### Scenario: приоритет и валидация

- GIVEN `code-scanner.config.json` с `concurrency.pi=2`
- WHEN `code-scanner scan .` без `--pi-concurrency` — применяется 2; с
  `--pi-concurrency 6` — применяется 6; при ключе `"concurency"` (опечатка)
  или `concurrency.pi=0` — exit 2 с именем ключа.

### Requirement: Источники внутренних доменов

Множество internal-domain MUST собираться объединением трёх источников:
встроенный seed (northwind.example, contoso.example, fabrikam.example) ∪ `--domains-file` ∪
домены, выведенные из env `NO_PROXY`/`no_proxy` (системный список внутренних
хостов — исходный интент). Из NO_PROXY MUST браться только значения, похожие
на домены/суффиксы (после нормализации `*.` и `.`-префиксов); порты,
wildcard `*` и IP-адреса MUST отбрасываться. Объединение дедуплицируется;
результат виден в preflight-выводе (количество, не значения).

#### Scenario: NO_PROXY дополняет seed

- GIVEN `NO_PROXY=localhost,.corp.northwind.example,192.0.2.17:8080`
- WHEN резолв доменов
- THEN `corp.northwind.example` добавлен к seed; IP:port и localhost отброшены.

### Requirement: Безопасная наблюдаемость

Stdout — ход сканирования и итоговая сводка; stderr — предупреждения, в том
числе о записи открытых фрагментов при `--reveal`. Логи MUST NOT содержать
текст файлов, значения секретов, ключи или mapping.

#### Scenario: логи чисты

- GIVEN прогон над fixture с посаженным секретом
- WHEN анализ stdout/stderr
- THEN значение секрета и значения env-ключей отсутствуют.
