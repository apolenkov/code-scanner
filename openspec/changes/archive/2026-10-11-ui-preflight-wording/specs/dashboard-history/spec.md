## MODIFIED Requirements

### Requirement: details.issues в preflight-failed

Ответ `preflight-failed` MUST нести `details.issues` со списком проблем
по потокам, каждая issue MUST уходить в `options.warn`. Форма MUST
рисовать список, а не общую фразу. Сырой stderr запущенной и упавшей
пробы MUST попадать только в `options.warn` (терминал оператора), с удалёнными
управляющими последовательностями терминала; в `details.issues` вместо него
MUST стоять фиксированная фраза. Адреса, которые формирует сам сканер, MUST
выводиться в обоих каналах через `safeOrigin`.

#### Scenario: проблемы видны и в логе, и в форме

- GIVEN скан стартует без `AGW_API_KEY` и `AGW_USER_ID`
- WHEN preflight падает
- THEN ответ содержит `issues` с обоими именами, warn вызван на каждую,
  форма показывает обе строки.

#### Scenario: сырой stderr пробы только в терминале

- GIVEN проба gitleaks упала и вернула stderr со служебным текстом
- WHEN preflight падает
- THEN `warn` получил строку с этим текстом, а `details.issues` содержит
  фиксированную фразу `probe failed` без него.
