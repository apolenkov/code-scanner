# detector-remote-agw Specification

## Purpose

Спека описывает поток `remote-agw`: асинхронный протокол опроса корпоративного сервиса AGW, допустимые формы ответа и обработку ошибок.

Соседние capability той же области: `detector-remote-agw-batching`.

## Requirements

### Requirement: Асинхронное взаимодействие с AGW

Детектор MUST отправлять `POST /agw/v1/anonymize` с `{text, options:
{returnAnonymizedMapping:true}}`, опрашивать `GET /agw/v1/anonymize?threadId&taskId`, затем
получать результат через `GET /agw/v1/threads/{threadId}/mapping`. Опция `verificationMode` MUST
NOT отправляться: режим верификации задаёт сервис, детектор его не переопределяет. Аутентификация:
`X-Api-Key` и `X-User-Id`.

#### Scenario: полный цикл на записанных ответах

- GIVEN подменённый `fetch`: submit 202 {threadId,taskId}, poll CREATED→COMPLETED,
  mapping с двумя сущностями
- WHEN detector.scan
- THEN возвращены две находки с kind по `type`; ни один redirect не
  выполнялся.

#### Scenario: статус верификации завершает опрос сразу

- GIVEN подменённый `fetch`: submit 202 {threadId,taskId}, первый опрос
  возвращает `PENDING_VERIFICATION`
- WHEN detector.scan
- THEN результат — ошибка `agw-verification-required`; после этого опроса
  детектор не отправляет в AGW ни одного запроса.

#### Scenario: запрос не переопределяет режим верификации

- GIVEN подменённый `fetch`, который записывает тела запросов
- WHEN detector.scan отправляет фрагмент
- THEN в `options` тела `POST /anonymize` нет поля `verificationMode`.

### Requirement: Базовый URL AGW и запрет редиректов

Базовый URL задаёт `AGW_BASE_URL` (требование «Адрес AGW из конфигурации»); перенаправления MUST
запрещаться. Один дедлайн охватывает отправку запроса, опросы статуса и получение mapping.

#### Scenario: общий дедлайн и запрет редиректов на запросах к AGW

- GIVEN адрес AGW задан в `AGW_BASE_URL`
- WHEN детектор отправляет фрагмент, опрашивает статус и получает mapping
- THEN каждый запрос идёт на этот адрес с `redirect: "error"`; когда общий дедлайн
  истекает на любом из этих шагов, результат — ошибка `agw-deadline`.

### Requirement: Повторы HTTP 429 и 5xx

Ответы HTTP 429 и 5xx MUST повторно запрашиваться с ограниченной задержкой и в пределах общего
дедлайна. Транспортный сбой без ответа сервера (ошибка соединения, DNS, таймаут установки
соединения) MAY повторно запрашиваться в том же ограниченном бюджете и под тем же дедлайном —
запрос не достиг сервера и безопасен к повтору; исчерпание бюджета даёт `agw-fetch-failed`. Коды
остальных ошибок задаёт требование «Классификация ошибок AGW».

#### Scenario: 429, 5xx и сбой соединения повторяются, потом ошибка

- WHEN AGW отвечает 429 или 5xx, либо соединения нет
- THEN запрос повторяется с паузой; после успеха проверка продолжается, а после
  исчерпания повторов результат — `agw-rate-limited`, `agw-server-error` или
  `agw-fetch-failed`.

### Requirement: Статусы отправки и опроса AGW

Статусы ожидания: документация версии 1.0 называет `PENDING`, а рабочий сервис возвращает
`CREATED`; в ответе на отправку MUST приниматься оба статуса, при опросе — также `PROCESSING`.

#### Scenario: принимаются оба названия статуса ожидания

- WHEN AGW отвечает на отправку `PENDING` или `CREATED`, а при опросе ещё и `PROCESSING`
- THEN детектор продолжает опрос до `COMPLETED` и получает находки.

### Requirement: Завершение опроса статусами верификации

Статусы верификации `PENDING_VERIFICATION`, `VERIFICATION_IN_PROGRESS`, `REJECTED` и
`VERIFICATION_FAILED` в ответе опроса MUST немедленно завершать обработку фрагмента ошибкой
`agw-verification-required`, без дальнейших опросов: сканер не проходит ручную верификацию, и
ожидание до исчерпания лимита опросов ничего не даёт. Потребитель — пользователь отчёта: по коду в
`summary.json` он видит, что ключу включена ручная верификация, а не безликий сбой.

#### Scenario: любой статус верификации виден в отчёте своим кодом

- GIVEN ключу AGW включена ручная верификация
- WHEN опрос возвращает `PENDING_VERIFICATION`, `VERIFICATION_IN_PROGRESS`, `REJECTED` или
  `VERIFICATION_FAILED`
- THEN новых запросов нет, а у файла код `agw-verification-required`, не общий сбой.

### Requirement: Неизвестные статусы опроса AGW

Неизвестные статусы опроса, кроме статусов верификации и допустимых статусов ожидания, MUST давать `agw-poll-unknown-status`. Проверка доступности до
сканирования SHOULD использовать `GET /agw/v1/health` без аутентификации.

#### Scenario: незнакомый статус опроса — ошибка

- WHEN опрос возвращает незнакомый статус
- THEN результат — `agw-poll-unknown-status`.

#### Scenario: доступность проверяется до скана

- WHEN запускается `scan` с потоком `agw`
- THEN предварительная проверка делает `GET <AGW_BASE_URL>/health` без ключей.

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

### Requirement: Ключи доступа и кэширование

Ключи `AGW_API_KEY` и `AGW_USER_ID` MUST читаться из переменных окружения.
Если хотя бы одного ключа нет, предварительная проверка MUST сообщить, что
нужно настроить. `detectorVersion` MUST включать версию адаптера и параметры
запроса.

#### Scenario: нет ключа

- GIVEN `AGW_API_KEY` не установлен
- WHEN preflight
- THEN exit 2 с сообщением, какую переменную экспортировать.

### Requirement: Классификация ошибок AGW

Ошибка потока `agw` MUST сообщаться кодом из закрытого набора. Потребители — пользователь отчёта
(`summary.json`) и оркестратор скана: по коду они различают причину, не видя ответа сервера. Код
MUST выбираться только по HTTP-статусу. Тело ответа с ошибкой MUST NOT читаться, а статус и тело
MUST NOT попадать в отчёт, диагностику и логи.

```text
| Ответ AGW                     | Код                                                               | Повтор |
| ----------------------------- | ----------------------------------------------------------------- | ------ |
| 401 или 403 на любом шаге     | `agw-auth`                                                        | нет    |
| 429 после исчерпания повторов | `agw-rate-limited`                                                | да     |
| 5xx после исчерпания повторов | `agw-server-error`                                                | да     |
| 400 или 413 на отправке       | `agw-submit-rejected`                                             | нет    |
| статус верификации при опросе | `agw-verification-required`                                       | нет    |
| прочий неожиданный статус     | `agw-submit-http`, `agw-poll-http` или `agw-mapping-http` по шагу | нет    |
```

Если общий дедлайн истекает во время повторов, результатом MUST быть `agw-deadline`.

#### Scenario: неверный ключ

- GIVEN подменённый `fetch`: submit отвечает 401
- WHEN detector.scan
- THEN результат — ошибка `agw-auth`; отправлен ровно один запрос.

#### Scenario: отказ в доступе к mapping

- GIVEN подменённый `fetch`: submit 202, poll COMPLETED, mapping отвечает 403
- WHEN detector.scan
- THEN результат — ошибка `agw-auth`.

#### Scenario: перегрузка сервиса

- GIVEN подменённый `fetch`: submit на каждую попытку отвечает 429
- WHEN detector.scan
- THEN после исчерпания повторов результат — ошибка `agw-rate-limited`.

#### Scenario: сбой сервера

- GIVEN подменённый `fetch`: submit на каждую попытку отвечает 503
- WHEN detector.scan
- THEN после исчерпания повторов результат — ошибка `agw-server-error`.

#### Scenario: отказ в приёме текста

- GIVEN подменённый `fetch`: submit отвечает 400 с телом
  `{"message":"text exceeds max length of 10000 characters"}`
- WHEN detector.scan
- THEN результат — ошибка `agw-submit-rejected`; повтора нет; тело ответа
  не прочитано.

#### Scenario: прочий статус сохраняет код шага

- GIVEN подменённый `fetch`: submit 202, опрос отвечает 404
- WHEN detector.scan
- THEN результат — ошибка `agw-poll-http`.

#### Scenario: код доходит до отчёта

- GIVEN детектор `agw` возвращает ошибку с кодом `agw-server-error` и
  сообщением, содержащим текст ответа сервера
- WHEN скан строит `summary.json`
- THEN в диагностике файла код `agw-server-error`; текста ответа сервера
  в отчёте нет.

### Requirement: Сохранение кодов ошибок в summary.json

Каждый код из таблицы MUST доходить до `summary.json` без замены на обобщённый `detector-error`.

#### Scenario: отказ доступа остаётся своим кодом

- GIVEN AGW отвечает 401 или 403
- WHEN скан доходит до отчёта
- THEN у файла в диагностике `agw-auth`, а не `detector-error`; любой другой код из
  таблицы тоже сохраняется.

### Requirement: Истёкший дедлайн не порождает необработанных отклонений

Транспорт AGW MUST парковать обработчик на промисе каждого HTTP-запроса до проверки отмены: если
общий дедлайн истёк к моменту шага, `abortable` MUST отклоняться кодом `agw-deadline`, а промис
запроса MUST NOT оставаться без обработчика. Необработанное отклонение в Node по умолчанию
завершает процесс и MUST NOT появляться на пути истёкшего дедлайна.

#### Scenario: дедлайн истёк до запроса

- GIVEN сигнал уже прерван и `fetch` отклоняется немедленно
- WHEN выполняется шаг запроса
- THEN вызывающий получает `agw-deadline`, `unhandledRejection` не возникает

### Requirement: Наблюдение отказа тела при отмене

Общий ограниченный reader HTTP MUST наблюдать rejection уже созданного чтения даже при ранее отменённом signal. Операция MUST сохранять контролируемую ошибку отмены и MUST NOT оставлять unhandled rejection после возврата.

#### Scenario: Signal отменён до reader

- GIVEN полученное тело HTTP сообщает отказ чтения
- WHEN общий signal уже отменён до первого reader.read
- THEN возвращается типизированная ошибка отмены
- AND pending чтение не создаёт unhandled rejection.

### Requirement: Адрес AGW из конфигурации

Поток `agw` SHALL брать базовый адрес из переменной окружения `AGW_BASE_URL`. Код и конфигурация по умолчанию SHALL NOT содержать адреса AGW. Адрес вне loopback SHALL использовать `https`. Без адреса preflight SHALL завершаться ошибкой, называющей `AGW_BASE_URL`.

#### Scenario: Адрес не задан

- **WHEN** выбран поток `agw`, а `AGW_BASE_URL` пуст
- **THEN** preflight сообщает об отсутствующей `AGW_BASE_URL` и не выполняет сетевой вызов
