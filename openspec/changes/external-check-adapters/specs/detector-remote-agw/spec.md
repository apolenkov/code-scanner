## MODIFIED Requirements

### Requirement: Асинхронное взаимодействие с AGW

Детектор MUST отправлять `POST /agw/v1/anonymize` с `{text, options:
{returnAnonymizedMapping:true}}`, опрашивать `GET /agw/v1/anonymize?threadId&taskId`,
затем получать результат через `GET /agw/v1/threads/{threadId}/mapping`.
Опция `verificationMode` MUST NOT отправляться: режим верификации задаёт
сервис, детектор его не переопределяет.
Аутентификация: `X-Api-Key` и `X-User-Id`. Базовый URL задаёт `AGW_BASE_URL` (требование «Адрес AGW из
конфигурации»); перенаправления MUST запрещаться. Один дедлайн охватывает отправку запроса,
опросы статуса и получение mapping. Ответы HTTP 429 и 5xx MUST повторно
запрашиваться с ограниченной задержкой и в пределах общего дедлайна.
Транспортный сбой без ответа сервера (ошибка соединения, DNS, таймаут
установки соединения) MAY повторно запрашиваться в том же ограниченном
бюджете и под тем же дедлайном — запрос не достиг сервера и безопасен к
повтору; исчерпание бюджета даёт `agw-fetch-failed`. Коды остальных
ошибок задаёт требование «Классификация ошибок AGW».
Статусы ожидания: документация версии 1.0 называет `PENDING`, а рабочий
сервис возвращает `CREATED`; в ответе на отправку MUST приниматься оба
статуса, при опросе — также `PROCESSING`.
Статусы верификации `PENDING_VERIFICATION`, `VERIFICATION_IN_PROGRESS`,
`REJECTED` и `VERIFICATION_FAILED` в ответе опроса MUST немедленно
завершать обработку фрагмента ошибкой `agw-verification-required`, без
дальнейших опросов: сканер не проходит ручную верификацию, и ожидание до
исчерпания лимита опросов ничего не даёт. Потребитель — пользователь
отчёта: по коду в `summary.json` он видит, что ключу включена ручная
верификация, а не безликий сбой. Прочие неизвестные статусы опроса MUST
давать `agw-poll-unknown-status`.
Проверка доступности до сканирования SHOULD использовать
`GET /agw/v1/health` без аутентификации.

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

## ADDED Requirements

### Requirement: Адрес AGW из конфигурации

Поток `agw` SHALL брать базовый адрес из переменной окружения `AGW_BASE_URL`. Код и конфигурация по умолчанию SHALL NOT содержать адреса AGW. Адрес вне loopback SHALL использовать `https`. Без адреса preflight SHALL завершаться ошибкой, называющей `AGW_BASE_URL`.

#### Scenario: Адрес не задан

- **WHEN** выбран поток `agw`, а `AGW_BASE_URL` пуст
- **THEN** preflight сообщает об отсутствующей `AGW_BASE_URL` и не выполняет сетевой вызов
