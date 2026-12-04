# Spec: cli-contract

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `piBatch`, `piBatchMaxFiles`,
`piBatchMaxInputTokens`, `piGate`, `domainsFile`, `namesFile`, `out`,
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
его границы) и гейт-классификатор (`piGate`) недоверенный файл не может ни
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

#### Scenario: репозиторий не включает гейт

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piGate.url`
- WHEN `code-scanner scan .` без `--config`
- THEN гейт выключен, адрес не используется, `piGate` перечислен в
  stderr-предупреждении; тот же файл через `--config` применяет гейт.

### Requirement: Предварительная проверка

До сканирования MUST проверяться: наличие `gitleaks` и `pi` (для включённых
потоков), env `AGW_API_KEY`/`AGW_USER_ID` (agw), `LLM_API_KEY` (pi), валидность
slim-профиля, читаемость целевого git-репозитория. Ошибки MUST быть
понятными: указывать, какой инструмент установить или какую переменную
настроить. При включённом гейте-классификаторе MUST проверяться
безопасность адреса (loopback или `https`, иначе код 2) и MUST печататься
предупреждение о границе данных для не-loopback адреса; доступность
сервиса гейта MUST NOT блокировать запуск.

#### Scenario: отсутствует gitleaks

- GIVEN gitleaks недоступен в PATH
- WHEN `code-scanner scan` с потоком oss
- THEN exit 2 и сообщение «install gitleaks (brew install gitleaks)».

#### Scenario: недоступный сервис гейта не блокирует скан

- GIVEN гейт включён адресом loopback, сервис не запущен
- WHEN `code-scanner scan .`
- THEN предварительная проверка проходит, прогон выполняется, группы
  уходят в `pi` с диагностикой `pi-gate-error`.

### Requirement: Флаги командной строки

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--pi-batch`, `--no-pi-batch`,
`--pi-gate-url`, `--pi-gate-threshold`, `--pi-gate-model`,
`--agw-concurrency`, `--no-cache`, `--reveal`, `--no-fail`. Неизвестный
флаг → exit 2 с usage.

`--pi-gate-url` включает гейт-классификатор перед потоком `pi`;
`--pi-gate-threshold` (дробное 0..1) задаёт порог отбора, по умолчанию
0,2; `--pi-gate-model` — имя модели в запросе, по умолчанию `kev-latest`.
Флаги гейта без потока `pi` MUST давать exit 2: гейт без Pi не имеет
смысла. Токен гейта флагом MUST NOT задаваться — только env-переменной.

Удалённые флаги и потоки (ADR 0009) MUST отклоняться отдельной ошибкой, а
не общей справкой о неизвестном флаге: `--pi-mode` и
`--pi-triage-threshold` с любым значением, а также `laya` в списке
`--streams` → exit 2 и сообщение, что флаг или поток удалён, с именем и
ссылкой на ADR 0009. Молчаливое игнорирование MUST NOT применяться:
запуск, который просил выборочный режим или классификатор, не должен
выглядеть как обычный полный прогон.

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

#### Scenario: гейт включается флагом

- GIVEN `code-scanner scan . --streams agw,pi --pi-gate-url http://127.0.0.1:8009`
- WHEN разбор аргументов
- THEN гейт включён с порогом 0,2 и моделью `kev-latest`.

#### Scenario: гейт без pi отклонён

- GIVEN `code-scanner scan . --streams agw,oss --pi-gate-url http://127.0.0.1:8009`
- WHEN разбор аргументов
- THEN exit 2 с сообщением, что гейт требует потока `pi`.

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
`piGate` (`url` — строка, `model` — строка, по умолчанию `kev-latest`,
`threshold` — дробное 0..1, по умолчанию 0,2, `timeoutMs` — целое > 0, по
умолчанию 30 000; только из `--config`),
`fioTaskTimeoutMs` (дедлайн задачи проверки ФИО в мс, по умолчанию
30_000), `out`, `customDetectors` (см. спеку detector-custom), `pi`
(`modelRevision`, `routeFingerprint` — операторские пины развёртывания
Pi; оба поля обязательны вместе, формат — безопасный идентификатор
пина). Приоритет MUST быть: CLI-флаг > config-файл > встроенный default.
Неизвестные ключи, неверные типы и значения вне диапазона
(concurrency 1..128, maxFileBytes > 0, fioTaskTimeoutMs > 0,
piBatchMaxInputTokens > 0, piGate.threshold 0..1, piGate.timeoutMs > 0)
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

#### Scenario: настройки гейта валидируются

- GIVEN `--config` указывает на файл с `piGate:{url:"http://gate.example"}`,
  `piGate:{threshold:1.5}` или `piGate:{timeoutMs:0}`
- WHEN `code-scanner scan .`
- THEN exit 2 с именем ключа и причиной: незащищённый удалённый адрес,
  порог вне 0..1, неположительный таймаут.

#### Scenario: удалённые ключи конфигурации

- GIVEN `--config` указывает на файл с `piMode:"full"`, `laya:{}` или
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 с указанием ключа и словом «removed».
