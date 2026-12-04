# Spec: catalog-report

## MODIFIED Requirements

### Requirement: Машинный формат `findings.json` версии 2

`findings.json` MUST быть стабильно сериализуемым (детерминированный порядок
полей и сортировка), читаемым viewer-ом и внешними инструментами; версия
схемы обязательна (`schemaVersion`). Новые прогоны MUST писать
`schemaVersion: 2` — включая виды `personal-data`/`corporate-sensitive`,
поле `piReviews` и покрытие `pi` по состояниям отбора. Чтение документов
`schemaVersion: 1` удалено решением ADR 0001; поддерживается только версия 2.
Порядок ключей объектов MUST определяться UTF-16 code-unit порядком
(`compareStrings`) и MUST NOT зависеть от локали хоста, версии ICU или
переменных `LC_*`: один и тот же вход MUST давать побайтово одинаковый
документ на любой машине.

#### Scenario: детерминизм

- GIVEN два прогона на одних mocked-входных
- WHEN сравнение findings.json
- THEN файлы побайтово идентичны.

#### Scenario: не-ASCII ключи не зависят от коллации

- GIVEN объект с ключами `a`, `z`, `ä`
- WHEN стабильная сериализация
- THEN порядок — `a`, `z`, `ä` (code-unit), независимо от локали хоста.
