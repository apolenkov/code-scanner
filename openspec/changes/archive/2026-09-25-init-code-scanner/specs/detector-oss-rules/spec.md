# Spec: detector-oss-rules

## ADDED Requirements

### Requirement: gitleaks по git-tracked множеству

Детектор MUST запускать `gitleaks dir <target> --report-format json` с
corp-TOML конфигом и пересекать результат с git-tracked множеством — находки
вне tracked-файлов MUST отбрасываться. Corp-TOML MUST генерироваться из
конфига прогона: `extend.useDefault` + `[[rules]]` для internal-domain
(домены из `--domains-file`, seed: northwind.example, contoso.example, fabrikam.example) и
confidentiality-marker («коммерческая тайна», «конфиденциально», «internal
use only», «do not distribute», …).

#### Scenario: находка в untracked файле отброшена

- GIVEN gitleaks вернул finding в `tmp.env`, которого нет в git ls-files
- WHEN нормализация
- THEN находка отсутствует в результате.

### Requirement: Гигиена промежуточных артефактов

Сырой gitleaks JSON (поля `Secret`, `Match` — plaintext) MUST писаться во
временный файл с правами 0600 вне дерева сканирования, MUST маскироваться до
нормализации находок и MUST удаляться после прогона. Plaintext секретов в
`findings.json`/логах без `--reveal` MUST NOT быть.

#### Scenario: посаженный секрет не утекает

- GIVEN fixture-файл с известным секретом `AKIA…`
- WHEN scan без --reveal
- THEN ни один файл в report-dir и ни один temp-файл после завершения не
  содержит значение секрета.

### Requirement: Проверка ФИО регулярными выражениями

В потоке `oss` проверка `person-name` MUST выполняться регулярными
выражениями в пуле `worker_threads`. Шаблоны ищут «Фамилия И. О.», «И. О.
Фамилия» и «Имя Фамилия» кириллицей в именительном падеже. Совпадение только
по шаблону получает `confidence:"low"`; совпадение со списком из
`--names-file` — `confidence:"high"`. MUST применяться список частых слов,
которые не являются именами. Шаблоны MUST иметь ограниченную сложность и не
вызывать чрезмерного возврата при поиске; это проверяется на специальной
фикстуре. Обработка MUST идти в пуле `worker_threads`, чтобы не блокировать
основной цикл событий Node.js.

#### Scenario: roster повышает confidence

- GIVEN `--names-file` содержит «Петров Пётр Петрович»; файл содержит
  «Петров П. П.»
- WHEN scan
- THEN находка `person-name` имеет `confidence:"high"`.

### Requirement: Дедлайн FIO-задачи и отмена воркера

Каждая FIO-задача в пуле MUST исполняться под составным сигналом: внешний
abort прогона ∪ per-task дедлайн `fioTaskTimeoutMs` (default 30_000 мс).
Истёкший дедлайн MUST прерывать задачу — пул завершает и пересоздаёт
воркер — а файл MUST получать диагностику `oss-fio-timeout`; прогон
продолжается. Abort внешнего сигнала во время задачи MUST давать результат
`skipped` (группа перепроверяется при resume), а не `error`. Отменённая
задача MUST NOT делать пул непригодным для последующих dispatch'ей.

#### Scenario: зависшая FIO-задача не вешает прогон

- GIVEN FIO-задача над файлом не завершается за `fioTaskTimeoutMs`
- WHEN дедлайн истекает
- THEN файл — `error` с кодом `oss-fio-timeout`, воркер терминирован,
  последующие файлы обработаны.

#### Scenario: внешний abort во время задачи

- GIVEN задача исполняется в пуле при срабатывании внешнего stop-сигнала
- WHEN задача прерывается
- THEN результат файла — `skipped`, а не `error`.

### Requirement: Разделение обязанностей внутри OSS-потока

Внутри потока `oss` Gitleaks MUST проверять `credential-secret`,
`internal-domain` и `confidentiality-marker`; регулярные выражения MUST
проверять `person-name`. Между этими двумя проверками не должно быть
повторяющихся правил. Другие потоки (`agw` и `pi`) могут независимо искать
находки тех же видов; совпадения между потоками объединяются общими
правилами модели находок.

#### Scenario: нет дублей на одном спане

- GIVEN `oss` и `pi` нашли один внутренний домен на одном диапазоне строк
- WHEN результаты объединяются
- THEN остаётся одна находка `internal-domain` с обоими источниками в
  `detectors`.
