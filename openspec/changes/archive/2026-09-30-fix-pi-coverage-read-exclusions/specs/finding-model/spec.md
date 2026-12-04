## MODIFIED Requirements

### Requirement: Verdict файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор). В режиме `triage` подходящий для `pi` файл, не
выбранный для `pi`, MUST получать причину вердикта `pi-not-selected` —
завершённое решение отбора, отличимое от `clean` и от технического
пропуска; такой файл MUST NOT объявляться проверенным всеми потоками.
Файл, исключённый на этапе чтения (`size`, `binary`, `encoding`,
`missing`, `symlink`, `submodule`, `untracked` или ошибка чтения), MUST NOT
получать причину `pi-not-selected`: его вердикт определяют этап чтения и
другие потоки (например, `skipped` с причиной `binary` или `flagged` с
находкой `oss`), а состояние `pi` — технический пропуск с причиной
`file-excluded` (спека scan-orchestration). Потребители — `findings.json`,
просмотрщик и дашборд.

#### Scenario: упавший поток виден в coverage

- GIVEN pi-поток упал на половине файлов
- WHEN формирование summary
- THEN coverage.pi.checked < total; такие файлы не учитываются как clean.

#### Scenario: неотобранный файл не «чист по всем потокам»

- GIVEN режим `triage`: группа чиста по `agw`/`oss`/`laya` и не отобрана
  для `pi`
- WHEN формирование verdict и summary
- THEN файл несёт причину `pi-not-selected`, покрытие `pi` —
  `not-selected`, и отчёт не утверждает чистоту по всем четырём потокам.

#### Scenario: исключённый файл сохраняет причину этапа чтения

- GIVEN режим `triage`: бинарный файл, в котором `oss` не нашёл находок
- WHEN формирование verdict
- THEN файл имеет вердикт `skipped` с причиной `binary`, состояние `pi` —
  `technical-skip` с причиной `file-excluded`, причина `pi-not-selected`
  отсутствует.
