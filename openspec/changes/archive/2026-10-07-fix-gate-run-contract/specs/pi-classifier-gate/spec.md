## ADDED Requirements

### Requirement: Отбор не меняет проверенный результат

Отбор classifier gate MUST сохранять файловый verdict, полученный первым этапом. Pi `not-selected` MUST NOT считаться техническим пропуском. Gate MUST получать комбинированный сигнал отмены текущего запуска, включающий deadline.

#### Scenario: Чистый файл отфильтрован

- GIVEN OSS успешно проверил файл без находок
- WHEN gate возвращает score ниже threshold
- THEN verdict остаётся clean, Pi имеет not-selected.

#### Scenario: Deadline во время classifier

- GIVEN classifier ждёт ответ и время запуска истекает
- WHEN комбинированный сигнал запуска отменяется по deadline
- THEN сигнал classifier также отменён, Pi не запускается после остановки.
