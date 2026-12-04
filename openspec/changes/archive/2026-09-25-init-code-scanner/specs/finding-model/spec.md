# Spec: finding-model

## ADDED Requirements

### Requirement: Нормализованная схема находки

Все детекторы MUST возвращать находки, нормализуемые к `Finding`:
`{id, paths[], kind, detectors[], severity, span?, excerpt, confidence,
detectorVersion, engines?: ("gitleaks" | "fio")[], ruleId?:
"corp-internal-domain" | "corp-confidentiality-marker"}`. `detectors`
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
относящихся ко всему файлу.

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
`credential-secret`, `confidentiality-marker`, либо `agw-entity` для
сущностей, которым не назначен один из четырёх основных видов, либо
`classifier-sensitive` для file-level вердикта потока `laya` (см. спеку
detector-laya). Группировка каталога по `kind` MUST давать шесть категорий.
AGW относит к `agw-entity` ответы с типами, не покрытыми основной
классификацией; другие потоки могут назначить этот вид явно в конфигурации.
`classifier-sensitive` MUST назначаться только потоком `laya` по
положительному вердикту модели.

#### Scenario: маппинг AGW-типа

- GIVEN AGW-замена с `type:"PERSON"`
- WHEN нормализация
- THEN `kind:"person-name"`; неизвестный type → `agw-entity`.

### Requirement: Важность находки и уровень уверенности

`severity` MUST вычисляться детерминированно как наибольший уровень между
базовой важностью вида находки и её `confidence`: `credential-secret` и
`confidentiality-marker` имеют базовый уровень `high`; `internal-domain` —
`medium`; `person-name` и `agw-entity` — `low`. Совпадение со списком имён
или подтверждение находки другим потоком повышает `confidence`; после слияния
находок эта уверенность не может быть ниже `medium`.

#### Scenario: два потока подтверждают

- GIVEN один span помечен oss-regex и pi как person-name
- WHEN fusion
- THEN одна находка, `detectors:["oss","pi"]`, confidence повышен.

### Requirement: Fusion/dedupe

Находки одного файла и вида с пересекающимися диапазонами `span` MUST
объединяться. В объединённой находке MUST сохраняться полный список
`detectors`, объединение известных `engines`, наибольшая `severity` и общий
диапазон строк. `ruleId` MUST сохраняться только при единственном
различимом значении у сливаемых находок; при нескольких разных `ruleId`
поле MUST отсутствовать — конфликт MUST NOT разрешаться выбором одного
значения. Неизвестные источники не подменяются известными.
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

### Requirement: Маскирование excerpt

По умолчанию `excerpt` MUST маскировать значение (крайние символы + `…` +
длина). `--reveal` сохраняет исходное значение и фиксируется в
`summary.json` как `"reveal": true`. Тест MUST доказывать отсутствие
посаженного секрета в report-директории в дефолтном режиме.

#### Scenario: маскирование по умолчанию

- GIVEN находка со значением «super-secret-token-value»
- WHEN запись отчёта без --reveal
- THEN excerpt = «su…ue [24]» (первые/последние 2 символа + `…` + длина),
  значение нигде в report-dir не встречается. Значения длиной ≤ 8
  маскируются целиком до «…» — два крайних символа раскрывали бы их
  почти полностью.

### Requirement: Verdict файла

`flagged | clean | error | skipped(reason)`; verdict `clean` при выключенном
или упавшем потоке MUST НЕ выставляться как «доказанная чистота» —
`summary.json` MUST содержать per-stream coverage (сколько файлов реально
проверил каждый детектор).

#### Scenario: упавший поток виден в coverage

- GIVEN pi-поток упал на половине файлов
- WHEN формирование summary
- THEN coverage.pi.checked < total; такие файлы не учитываются как clean.
