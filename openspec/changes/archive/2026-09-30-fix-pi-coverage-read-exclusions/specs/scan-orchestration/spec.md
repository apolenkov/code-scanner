## MODIFIED Requirements

### Requirement: Покрытие pi в режиме triage

Поток `pi` MUST учитывать покрытие каждого пути состояниями `checked`,
`not-selected`, технический пропуск и `error`. `not-selected` MUST
фиксироваться как завершённое решение отбора: файл получает причину
вердикта `pi-not-selected`, не считается проверенным `pi` и не
участвует в подтверждении «все потоки чисты». `summary.json` MUST
содержать счётчики путей: подходящих (eligible), отобранных (selected),
проверенных (checked), не отобранных (not-selected), ошибочных (error) и
технически пропущенных (technical-skipped) — а также число раздельных
вызовов `pi` по SHA-группам. Счётчики MUST сходиться: `eligible` равен
`selected` + `not-selected`, а `selected` равен `checked` + `error` +
`technical-skipped`. Отобранная группа, не вызванная из-за `piMaxFiles`,
и отобранная группа, превысившая предел 256 KiB, MUST учитываться как
`technical-skipped` внутри `selected`, а не как `not-selected`.

Путь, исключённый на этапе чтения, MUST NOT считаться подходящим для
`pi`. Исключёнными считаются псевдогруппы с причиной `size`, `binary` или
`encoding`, которые может проверять детектор с `scansSkipped`, и файлы,
отсечённые до детекторов: `missing`, `symlink`, `submodule`, `untracked`
и ошибки чтения. При включённом `pi` такой путь MUST получать состояние
`technical-skip` с причиной `file-excluded` в любом режиме `pi`, в том
числе когда другой поток нашёл в нём находку. Решение `not-selected` и
причина `pi-not-selected` MUST NOT присваиваться исключённому пути.
Исключённый путь MUST NOT входить ни в `eligible`, ни в `not-selected`,
ни в `technical-skipped`; его общий вердикт, причина пропуска и находки
других потоков MUST сохраняться. Потребители — запись отчёта CLI `scan`,
центральная история и выгрузка отчёта из неё, просмотрщик и дашборд.

Прогресс скана (`done`, `pending`) MUST считать решение `pi` по
исключённому пути завершённым так же, как решение `not-selected`.
Потребители — прогресс CLI и живой прогресс дашборда.

#### Scenario: сводка различает неотобранные

- GIVEN режим `triage`: из 10 подходящих путей отобраны 5, из них 3
  проверены, 1 завершился ошибкой и 1 отрезан `piMaxFiles`
- WHEN формируется `summary.json`
- THEN покрытие `pi` содержит eligible=10, selected=5, checked=3,
  not-selected=5, error=1, technical-skipped=1; неотобранные пути несут
  причину `pi-not-selected` и не объявляются чистыми по `pi`.

#### Scenario: исключённые на этапе чтения пути вне счётчиков pi

- GIVEN режим `full`, поток `pi`; в репозитории текстовый файл, бинарный
  файл, файл больше `maxFileBytes` и символическая ссылка
- WHEN формируется `summary.json`
- THEN покрытие `pi` содержит eligible=1, selected=1, checked=1,
  not-selected=0, error=0, technical-skipped=0; три исключённых пути
  несут состояние `technical-skip` с причиной `file-excluded` и сохраняют
  причины пропуска `binary`, `size` и `symlink`.

#### Scenario: находка в исключённом файле не делает его неотобранным

- GIVEN режим `triage`, потоки `oss`, `laya` и `pi`; поток `oss` нашёл
  секрет в бинарном файле
- WHEN формируется итог прогона
- THEN бинарный файл имеет вердикт `flagged` с находкой `oss`, состояние
  `pi` — `technical-skip` с причиной `file-excluded`, и он не учтён ни в
  `eligible`, ни в `not-selected`.

#### Scenario: прогресс завершает исключённый путь

- GIVEN поток `pi` и репозиторий из текстового и бинарного файлов
- WHEN скан завершён
- THEN прогресс содержит done=2, total=2 и pending=0, как и до правила об
  исключённых путях.
