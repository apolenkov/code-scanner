# Spec: finding-model

## REMOVED Requirements

### Requirement: Verdict файла

**Причина**: требование переписано без упоминаний удалённых `laya` и `triage` (ADR 0009); сценарии изменились, поэтому изменённая версия вводится под новым именем.
**Миграция**: заменено требованием «Вердикт файла».

## MODIFIED Requirements

### Requirement: Группы видов находок

`kind` MUST быть одним из: `person-name`, `internal-domain`,
`credential-secret`, `confidentiality-marker`, `personal-data`,
`corporate-sensitive`, либо `agw-entity` для сущностей, которым не назначен
один из основных видов. Группировка каталога по `kind` для новых прогонов
MUST давать семь категорий. Вид `classifier-sensitive` устарел: поток
`laya`, назначавший его, удалён (ADR 0009), новые прогоны его не создают,
но читатели истории, отчётов и кэша MUST принимать его в старых данных.
AGW относит к `agw-entity` ответы с типами, не покрытыми основной
классификацией; другие потоки могут назначить этот вид явно в конфигурации.
`personal-data` — персональные данные помимо ФИО; `corporate-sensitive` —
непубличная корпоративная информация без обязательного грифа; оба вида
назначаются находками потока `pi` (и другими потоками по их контрактам);
публично доступный контакт MUST относиться к `personal-data` независимо
от контекста.

#### Scenario: маппинг AGW-типа

- GIVEN AGW-замена с `type:"PERSON"`
- WHEN нормализация
- THEN `kind:"person-name"`; неизвестный type → `agw-entity`.

#### Scenario: новые виды полны

- GIVEN находки всех видов
- WHEN группировка каталога по `kind`
- THEN видны семь категорий: четыре основные, `agw-entity`,
  `personal-data`, `corporate-sensitive`.

#### Scenario: устаревший вид читается

- GIVEN история или отчёт старого прогона с находкой `classifier-sensitive`
  потока `laya`
- WHEN чтение истории, открытие отчёта или выгрузка
- THEN находка читается без ошибки с прежним видом и уровнем `medium`.

### Requirement: Важность находки и уровень уверенности

`severity` MUST вычисляться детерминированно как наибольший уровень между
базовой важностью вида находки и её `confidence`: `credential-secret` и
`confidentiality-marker` имеют базовый уровень `high`; `internal-domain`
и `corporate-sensitive` — `medium` (устаревший `classifier-sensitive` в
старых данных — тоже `medium`); `person-name`,
`agw-entity` и `personal-data` — `low`. Совпадение со списком имён
или подтверждение находки другим потоком повышает `confidence`; после слияния
находок эта уверенность не может быть ниже `medium`. Новые собственные
находки `pi` MUST создаваться с `confidence:"medium"` — общая политика
важности применяется без исключений.

#### Scenario: два потока подтверждают

- GIVEN один span помечен oss-regex и pi как person-name
- WHEN fusion
- THEN одна находка, `detectors:["oss","pi"]`, confidence повышен.

#### Scenario: новая находка pi — medium

- GIVEN ответ `pi` с новой находкой `corporate-sensitive`
- WHEN нормализация
- THEN находка имеет `confidence:"medium"` и `severity:"medium"`.

## ADDED Requirements

### Requirement: Вердикт файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор). Причина вердикта `pi-not-selected` устарела:
новые прогоны её не пишут, читатели MUST принимать её в старых данных.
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

#### Scenario: исключённый файл сохраняет причину этапа чтения

- GIVEN бинарный файл, в котором `oss` не нашёл находок
- WHEN формирование verdict
- THEN файл имеет вердикт `skipped` с причиной `binary`, состояние `pi` —
  `technical-skip` с причиной `file-excluded`, причина `pi-not-selected`
  отсутствует.
