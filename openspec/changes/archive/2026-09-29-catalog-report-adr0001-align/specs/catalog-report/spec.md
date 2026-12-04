## REMOVED Requirements

### Requirement: Машинный формат `findings.json`

**Причина**: требование обещало чтение `schemaVersion: 1`, удалённое ADR 0001.
**Миграция**: заменено требованием «Машинный формат `findings.json` версии 2».

## ADDED Requirements

### Requirement: Машинный формат `findings.json` версии 2

`findings.json` MUST быть стабильно сериализуемым (детерминированный порядок
полей и сортировка), читаемым viewer-ом и внешними инструментами; версия
схемы обязательна (`schemaVersion`). Новые прогоны MUST писать
`schemaVersion: 2` — включая виды `personal-data`/`corporate-sensitive`,
поле `piReviews` и покрытие `pi` по состояниям отбора. Чтение документов
`schemaVersion: 1` удалено решением ADR 0001; поддерживается только версия 2.

#### Scenario: детерминизм

- GIVEN два прогона на одних mocked-входных
- WHEN сравнение findings.json
- THEN файлы побайтово идентичны.

## MODIFIED Requirements

### Requirement: Новые данные в переносимых выгрузках

`findings.db` отчёта MUST нести схему истории v8 с оценками `laya`,
решениями отбора `pi` и `piReviews` находок. `findings.sarif` MUST
включать новые данные в properties: вид находки (включая
`personal-data`/`corporate-sensitive`), решения отзывов `pi` и безопасные
коды причин — поле `message` по-прежнему содержит только маскированный
фрагмент. Выгрузки MUST NOT содержать сырых промптов, текста файлов и
свободного текста ответов модели.

#### Scenario: sarif и db несут новые поля

- GIVEN прогон `triage` с отзывами `pi` и оценками `laya`
- WHEN читаются `findings.db` и `findings.sarif`
- THEN `findings.db` содержит таблицы оценок и отбора и `piReviews`, а
  `findings.sarif` несёт вид, решения отзывов и коды причин в properties
  с маскированным `message`.
