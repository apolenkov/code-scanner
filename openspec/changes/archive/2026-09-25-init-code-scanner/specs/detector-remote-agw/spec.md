# Spec: detector-remote-agw

## ADDED Requirements

### Requirement: Асинхронное взаимодействие с AGW

Детектор MUST отправлять `POST /agw/v1/anonymize` с `{text, options:
{returnAnonymizedMapping:true}}`, опрашивать `GET /agw/v1/anonymize?threadId&taskId`,
затем получать результат через `GET /agw/v1/threads/{threadId}/mapping`.
Аутентификация: `X-Api-Key` и `X-User-Id`. Базовый URL зафиксирован в коде;
перенаправления MUST запрещаться. Один дедлайн охватывает отправку запроса,
опросы статуса и получение mapping. Ответы HTTP 429 и 5xx MUST повторно
запрашиваться с ограниченной задержкой и в пределах общего дедлайна.
Статусы ожидания: документация версии 1.0 называет `PENDING`, а рабочий
сервис возвращает `CREATED`; в ответе на отправку MUST приниматься оба
статуса, при опросе — также `PROCESSING`. Проверка доступности до сканирования
SHOULD использовать `GET /agw/v1/health` без аутентификации.

#### Scenario: полный цикл на записанных ответах

- GIVEN подменённый `fetch`: submit 202 {threadId,taskId}, poll CREATED→COMPLETED,
  mapping с двумя сущностями
- WHEN detector.scan
- THEN возвращены две находки с kind по `type`; ни один redirect не
  выполнялся.

### Requirement: Допустимые пустые поля в ответе

`scores:null`, `detectedEntitiesSummary:[]`, `file:null` MUST считаться
валидным ответом со статусом COMPLETED (так ведёт себя рабочий сервис).
Mapping MUST сохранять `{original, placeholder, type}` по каждой сущности;
повторяющиеся placeholders MUST NOT перезатирать друг друга.

#### Scenario: scores null не роняет результат

- GIVEN COMPLETED-ответ с `scores:null` и пустым summary
- WHEN парсинг
- THEN результат валиден; находки строятся по mapping.

### Requirement: Признак находки берётся из mapping

Наличие/отсутствие находок MUST определяться mapping-entries, а не
`detectedEntitiesSummary`/`scores`. Отсутствие замен от AGW MUST NOT
считаться доказательством чистоты файла.

#### Scenario: пустой summary при непустом mapping

- GIVEN COMPLETED с `detectedEntitiesSummary:[]` и mapping с 1 PERSON
- WHEN scan
- THEN находка присутствует.

### Requirement: Восстановление строк находок

Позиция сущности MUST восстанавливаться поиском `original` в исходном тексте
по порядку `{{TYPE:n}}` в `anonymizedText`. Если `original` не найден
точным поиском, детектор MUST выполнить нормализованный поиск. Если он тоже
не дал результата, находка относится ко всему файлу, не содержит `span` и
получает `confidence:"low"`. Молчаливое отбрасывание MUST NOT допускаться.

#### Scenario: повторное имя

- GIVEN «Иванов» встречается 5 раз; AGW заменил 2 вхождения
- WHEN позиционирование
- THEN находки получают диапазоны строк корректных вхождений либо относятся
  ко всему файлу с низким уровнем уверенности.

### Requirement: Обработка больших файлов фрагментами

Файлы больше `AGW_CHUNK_BYTES` (по умолчанию 16 KiB) MUST делиться по
границам строк на фрагменты с перекрытием около 1 KiB; находки на стыках
MUST объединяться по общим правилам.
Сущность на границе чанка MUST быть обнаружена (фикстура обязательна).

#### Scenario: сущность на стыке

- GIVEN файл 20 KiB, ФИО на границе первых 16 KiB
- WHEN scan
- THEN находка найдена ровно один раз.

### Requirement: Ключи доступа и кэширование

Ключи `AGW_API_KEY` и `AGW_USER_ID` MUST читаться из переменных окружения.
Если хотя бы одного ключа нет, предварительная проверка MUST сообщить, что
нужно настроить. `detectorVersion` MUST включать версию адаптера и параметры
запроса.

#### Scenario: нет ключа

- GIVEN `AGW_API_KEY` не установлен
- WHEN preflight
- THEN exit 2 с сообщением, какую переменную экспортировать.
