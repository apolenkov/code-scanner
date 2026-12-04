# Spec: finding-model

## MODIFIED Requirements

### Requirement: Нормализованная схема находки

Все детекторы MUST возвращать находки, нормализуемые к `Finding`:
`{id, paths[], kind, detectors[], severity, span?, excerpt, confidence,
detectorVersion, engines?: ("gitleaks" | "fio")[], ruleId?:
"corp-internal-domain" | "corp-confidentiality-marker", piReviews?[]}`.
`detectors`
содержит потоки-подтверждения;
необязательное `engines` содержит безопасные идентификаторы движков. Для OSS
допустимы `gitleaks` и `fio`. Отсутствующее поле у старой записи означает
неизвестный движок и MUST NOT выводиться эвристически. Необязательный
`ruleId` содержит безопасный идентификатор встроенного корпоративного
правила; допустимы только перечисленные значения allowlist, любой другой
RuleID источника MUST отбрасываться при нормализации. Отсутствующий
`ruleId` у старой или сторонней записи MUST NOT восстанавливаться
эвристически. `engines` и `ruleId` MUST NOT влиять на `id`. `id` MUST быть
стабильным хэшем (file+kind+line+detector).
`span` задаёт строки (`startLine`/`endLine`) и отсутствует у находок,
относящихся ко всему файлу. Необязательный `piReviews` содержит записи
отзывов Pi (спека detector-pi-agent) и MUST NOT влиять на `id`.

#### Scenario: схема сериализации

- GIVEN находка от любого детектора
- WHEN нормализация
- THEN объект соответствует схеме и round-trip через JSON идентичен.

#### Scenario: движок OSS

- GIVEN находка создана Gitleaks или ФИО-движком
- WHEN нормализация
- THEN `engines` содержит соответственно `gitleaks` или `fio`, а ID находки
  не меняется из-за идентификатора движка.

#### Scenario: безопасный идентификатор правила

- GIVEN находка OSS от встроенного правила `corp-internal-domain` и находка
  от стороннего RuleID Gitleaks
- WHEN нормализация
- THEN первая сохраняет `ruleId:"corp-internal-domain"`, у второй поле
  отсутствует, а ID находок не меняется из-за идентификатора правила.

### Requirement: Группы видов находок

`kind` MUST быть одним из: `person-name`, `internal-domain`,
`credential-secret`, `confidentiality-marker`, `personal-data`,
`corporate-sensitive`, либо `agw-entity` для
сущностей, которым не назначен один из основных видов, либо
`classifier-sensitive` для находки на подозрительном диапазоне со `span`
потока `laya` (см. спеку detector-laya). Группировка каталога по `kind`
MUST давать восемь категорий.
AGW относит к `agw-entity` ответы с типами, не покрытыми основной
классификацией; другие потоки могут назначить этот вид явно в конфигурации.
`classifier-sensitive` MUST назначаться только потоком `laya` по
положительному вердикту модели. `personal-data` — персональные данные
помимо ФИО; `corporate-sensitive` — непубличная корпоративная информация
без обязательного грифа; оба вида назначаются находками потока `pi` (и
другими потоками по их контрактам); публично доступный контакт MUST
относиться к `personal-data` независимо от контекста.

#### Scenario: маппинг AGW-типа

- GIVEN AGW-замена с `type:"PERSON"`
- WHEN нормализация
- THEN `kind:"person-name"`; неизвестный type → `agw-entity`.

#### Scenario: новые виды полны

- GIVEN находки всех видов
- WHEN группировка каталога по `kind`
- THEN видны восемь категорий: четыре основные, `agw-entity`,
  `classifier-sensitive`, `personal-data`, `corporate-sensitive`.

### Requirement: Важность находки и уровень уверенности

`severity` MUST вычисляться детерминированно как наибольший уровень между
базовой важностью вида находки и её `confidence`: `credential-secret` и
`confidentiality-marker` имеют базовый уровень `high`; `internal-domain`,
`classifier-sensitive` и `corporate-sensitive` — `medium`; `person-name`,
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

- GIVEN triage-ответ `pi` с новой находкой `corporate-sensitive`
- WHEN нормализация
- THEN находка имеет `confidence:"medium"` и `severity:"medium"`.

### Requirement: Fusion/dedupe

Находки одного файла и вида с пересекающимися диапазонами `span` MUST
объединяться. В объединённой находке MUST сохраняться полный список
`detectors`, объединение известных `engines`, наибольшая `severity` и общий
диапазон строк. `ruleId` MUST сохраняться только при единственном
различимом значении у сливаемых находок; при нескольких разных `ruleId`
поле MUST отсутствовать — конфликт MUST NOT разрешаться выбором одного
значения. Неизвестные источники не подменяются известными.
`piReviews` сливаемых находок MUST объединяться с сохранением всех
исходных ID — отзыв MUST NOT теряться при слиянии.
Находки разных видов на одном диапазоне MUST NOT объединяться.

#### Scenario: разные виды не сливаются

- GIVEN span X = person-name, span X = confidentiality-marker
- WHEN fusion
- THEN остаются две находки.

#### Scenario: слияние известных движков

- GIVEN одинаковую находку подтвердили OSS-движки Gitleaks и ФИО
- WHEN fusion
- THEN `engines` содержит оба безопасных идентификатора в стабильном порядке.

#### Scenario: конфликт идентификаторов правил

- GIVEN сливаемые находки несут разные допустимые `ruleId`
- WHEN fusion
- THEN объединённая находка не содержит `ruleId`; ни один идентификатор
  не выбирается произвольно.

#### Scenario: отзывы переживают слияние

- GIVEN две сливаемые находки, у каждой `piReviews` со своими исходными ID
- WHEN fusion
- THEN объединённая находка содержит отзывы по всем исходным ID обеих
  находок.

### Requirement: Verdict файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор). В режиме `triage` файл, не выбранный для `pi`,
MUST получать причину вердикта `pi-not-selected` — завершённое решение
отбора, отличимое от `clean` и от технического пропуска; такой файл MUST
NOT объявляться проверенным всеми потоками.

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
