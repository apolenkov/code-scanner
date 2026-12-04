## MODIFIED Requirements

### Requirement: Флаги командной строки

CLI MUST поддерживать флаги: `--out`, `--streams agw,pi,oss`,
`--domains-file`, `--names-file`, `--max-file-bytes`, `--concurrency`,
`--pi-concurrency`, `--pi-max-files`, `--pi-batch`, `--no-pi-batch`,
`--pi-gate-url`, `--pi-gate-threshold`, `--pi-gate-model`,
`--no-pi-gate`,
`--agw-concurrency`, `--no-cache`, `--reveal`, `--no-fail`. Неизвестный
флаг → exit 2 с usage.

`--pi-gate-url` задаёт адрес гейта-классификатора перед потоком `pi`
(старший источник адреса); `--pi-gate-threshold` (дробное 0..1) задаёт
порог отбора, по умолчанию 0,2; `--pi-gate-model` — имя модели в
запросе, по умолчанию `kev-latest`. `--no-pi-gate` выключает гейт
безусловно и восстанавливает прежнюю идентичность прогона байт-в-байт.
Флаги гейта без потока `pi` MUST давать exit 2: гейт без Pi не имеет
смысла. Токен гейта флагом MUST NOT задаваться — только env-переменной
`CODE_SCANNER_PI_GATE_TOKEN`; адрес также принимает env-переменная
`CODE_SCANNER_PI_GATE_URL` (ниже флага, выше доверенного конфига), а пин
развёртывания — пара `CODE_SCANNER_PI_GATE_REVISION` и
`CODE_SCANNER_PI_GATE_ROUTE` (обе вместе; уступают пину доверенного
`--config`) — канал пина для `ui` без доверенного файла.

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
  `pi@0.8.0:<modelId>+batch`; явный флаг не меняет поведения.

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

#### Scenario: отказ от гейта флагом

- GIVEN `code-scanner scan . --streams agw,pi --no-pi-gate` при
  `CODE_SCANNER_PI_GATE_URL` в окружении
- WHEN разбор аргументов
- THEN гейт выключен (`opt-out`), идентичность прогона прежняя; флаг
  побеждает и env-адрес, и `piGate` доверенного конфига.
