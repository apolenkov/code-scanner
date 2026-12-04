# Spec: finding-model

## MODIFIED Requirements

### Requirement: Вердикт файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор). Причина вердикта `pi-not-selected` пишется
только гейтом-классификатором (спека `pi-classifier-gate`) в режиме
`pi`, вернувшем состояние `not-selected`; новые прогоны без гейта её не
пишут, а читатели MUST принимать её и в старых данных. Файл, исключённый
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

#### Scenario: отсеянный гейтом файл сохраняет находки потока

- GIVEN гейт отсеял файл, в котором поток `oss` не нашёл находок
- WHEN формирование verdict
- THEN файл имеет состояние `pi` `not-selected` с причиной
  `pi-not-selected`, его вердикт определяется другими потоками, а покрытие
  `oss` по файлу не меняется.
