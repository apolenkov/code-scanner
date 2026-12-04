# Spec: catalog-report

## MODIFIED Requirements

### Requirement: Содержимое сводки `summary.json`

Файл MUST содержать цель и время прогона, количество файлов по статусам,
виды и уровни важности находок, покрытие и ошибки по каждому потоку,
использование токенов `pi`, версии детекторов, хэш конфигурации,
длительность, признак `reveal`, фактический режим фрагментов `excerptMode`
и причину завершения. `excerptMode` MUST быть `masked`, `revealed` или
`not-stored`; `reveal` описывает настройку прогона и MUST сохраняться как факт,
даже если фрагменты не были сохранены в переносимом отчёте.

Для потока `pi` сводка MUST содержать `piMode` (всегда `full`; поле
сохранено для читателей формата v2) и счётчики путей: eligible, selected,
checked, not-selected, error, технически пропущенные — а также число
раздельных вызовов `pi` по SHA-группам. Счётчик `not-selected` MUST
равняться числу путей, отсеянных гейтом-классификатором (спека
`pi-classifier-gate`), и MUST быть нулём, когда гейт выключен. Поле
`timings` содержит `totalWallMs` и `piCallMs`; ключа `layaCallMs` нет.

Сводка MUST содержать блок `piGate`, когда прогон нёс разрешённое
состояние гейта: `status {enabled, reason, model?, revision?,
threshold?}` и, при наличии живых вызовов, `usage {calls, input,
output}`. Причина MUST быть значением закрытого списка
`PiGateStatus.reason`, включая `pi-gate-disabled` предохранителя. Токены
гейта MUST NOT входить в `usage.piTokens`. Просмотрщик MUST показывать
состояние гейта и его причину рядом с покрытием `pi`, включая причину
`pi-not-selected` отсеянных путей.

Перед записью отчёта CLI `scan` MUST сверять счётчики покрытия `pi` с
состояниями путей в `findings.json`. `eligible` MUST равняться числу путей
с состоянием `pi` без причины `file-excluded`; `selected`, `checked`,
`error` и технически пропущенные MUST считаться только
среди этих путей; число вызовов MUST равняться `usage.piCalls` и не
превышать `selected`. Путь с причиной `file-excluded` MUST иметь состояние
`technical-skip` и не иметь причины отбора. Расхождение MUST завершать
запись отчёта ошибкой `scan: Pi report metadata is inconsistent`, а
история прогона получает статус `failed`; путь, исключённый на этапе
чтения, сам по себе MUST NOT приводить к этой ошибке. Выгрузка отчёта из
истории MUST применять то же правило сверки (спека dashboard-history).

#### Scenario: summary полнота

- GIVEN прогон над тестовым набором файлов
- WHEN читается `summary.json`
- THEN все перечисленные поля присутствуют и согласованы с `findings.json`.

#### Scenario: переносимый отчёт раскрывающего прогона

- GIVEN прогон с `--reveal`, выгруженный из центральной истории
- WHEN переносимый отчёт заменяет несохранённые фрагменты на `…`
- THEN `summary.json` сохраняет `reveal: true`, указывает
  `excerptMode: "not-stored"`, а просмотрщик скрывает заглушки и объясняет,
  что фрагменты не записаны.

#### Scenario: прогон с исключёнными файлами записывает отчёт

- GIVEN CLI `scan` с потоком `pi` над репозиторием из текстового файла,
  бинарного файла и символической ссылки
- WHEN записывается отчёт
- THEN прогон завершается статусом `completed`, `summary.json` содержит
  eligible=1, selected=1, checked=1, not-selected=0, technical-skipped=0,
  а оба исключённых файла в `findings.json` несут `technical-skip` с
  причиной `file-excluded`.

#### Scenario: расхождение счётчиков останавливает запись

- GIVEN итог прогона с включённым `pi`, где `checked` в сводке не
  равен числу путей `checked` в `findings.json`
- WHEN CLI `scan` записывает отчёт
- THEN запись завершается ошибкой
  `scan: Pi report metadata is inconsistent`, а история прогона получает
  статус `failed`.

#### Scenario: сводка прогона pi

- GIVEN прогон: 26 подходящих путей, вызовов `pi` — 25 по SHA-группам (одна
  пара идентичных файлов), один путь получил технический пропуск
- WHEN читается `summary.json`
- THEN `piMode:"full"`, eligible=26, selected=26, checked=25, not-selected=0,
  error=0, technical-skipped=1 и число вызовов 25 согласованы с
  `findings.json`; ключа `layaCallMs` нет.

#### Scenario: сводка прогона с гейтом

- GIVEN прогон с включённым гейтом, где 3 пути отсеяны классификатором
- WHEN записывается `summary.json`
- THEN `not-selected` равен 3, `selected` равен `eligible` минус 3, сверка
  счётчиков с состояниями путей проходит, а отсеянные пути несут причину
  `pi-not-selected` в `findings.json`; блок `piGate` содержит
  `status.enabled=true` и `usage` с числом вызовов классификатора.

#### Scenario: сводка прогона со сработавшим предохранителем

- GIVEN прогон, где гейт был снят предохранителем
- WHEN читается `summary.json`
- THEN `piGate.status.reason` равен `pi-gate-disabled`,
  `status.enabled` ложно, а `usage` содержит вызовы до срабатывания.
