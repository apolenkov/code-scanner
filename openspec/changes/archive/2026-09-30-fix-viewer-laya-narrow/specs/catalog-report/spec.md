## ADDED Requirements

### Requirement: Оценки Laya на узком экране

Ящик файла MUST показывать все четыре оценки Laya каждого диапазона в окне 375 px без горизонтальной прокрутки: до 640 px как список «подпись — значение», с 640 px как таблицу. Подписи и значения MUST оставаться доступными для вспомогательных технологий.

#### Scenario: Окно 375 px

- GIVEN файл с оценками Laya и окно 375 px
- WHEN открыт ящик файла
- THEN видны Personal Data, Credentials, Corporate Information и Confidentiality Marker с их значениями.
