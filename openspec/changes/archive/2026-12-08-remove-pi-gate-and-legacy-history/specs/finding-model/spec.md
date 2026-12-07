## MODIFIED Requirements

### Requirement: Вердикт файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор). Причина вердикта `pi-not-selected` и состояние `pi`
`not-selected` остаются в формате: текущая версия их не пишет, а читатели
MUST принимать их из сохранённых данных. Файл, исключённый
на этапе чтения (`size`, `binary`, `encoding`,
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

#### Scenario: исключённый файл сохраняет причину этапа чтения

- GIVEN бинарный файл, в котором `oss` не нашёл находок
- WHEN формирование verdict
- THEN файл имеет вердикт `skipped` с причиной `binary`, состояние `pi` —
  `technical-skip` с причиной `file-excluded`, причина `pi-not-selected`
  отсутствует.

#### Scenario: сохранённое решение отбора читается

- GIVEN сохранённые данные, где у файла состояние `pi` `not-selected` с
  причиной `pi-not-selected`
- WHEN они читаются
- THEN чтение завершается без ошибки, состояние и причина совпадают с
  записанными.
