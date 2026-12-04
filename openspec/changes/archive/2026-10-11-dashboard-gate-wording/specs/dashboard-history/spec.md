## MODIFIED Requirements

### Requirement: Честная форма New scan

Форма MUST при открытии автоматически запускать проверку и показывать
у каждого потока строку статуса: «checking…», затем «available»,
«unavailable: \<reason\>» (снят, disabled) или «unknown: \<reason\>»
(выбираем с предупреждением). Фраза «credentials are checked when the
scan starts» MUST отсутствовать. Флаг «AGW rejected in scan #…» из
localStorage MUST использоваться только как запасной, когда живая
проверка вернула `unknown`; источником правды MUST быть живая проверка.
Статус `oss` MUST быть `available` только когда подтверждён хотя бы один
инструмент; если ни один не подтверждён, а часть проверок не уложилась в
потолок времени, статус — `unknown`, а не `available`.

Под строкой pi MUST быть строка гейта Kev простыми словами: `running` —
«Kev gate is running — files it clears skip Pi, so the scan is faster»;
`down` — «Optional Kev gate is not reachable — every file goes to Pi (slower)»; `off`/`unpinned`/`pin-mismatch` — коротко
«Optional Kev gate is off: \<reason\>». Пресеты и «Start scan» MUST учитывать
результат: недоступные потоки не выбираются; если runnable пуст — Start
заблокирован с понятным пояснением. Плашка про pin MUST быть одной
понятной фразой без `modelRevision`/`routeFingerprint`/`--config`
в основном тексте плюс `<details>` «How to pin». «Re-check» MUST
запускать проверку заново с обходом кэша. Статусы MUST читаться текстом,
а не только цветом; результат проверки MUST объявляться через
`aria-live="polite"`; клавиатурное управление MUST NOT ломаться. Остальное
поведение (runnable-фильтр Start, очистка ошибки старта, список
`details.issues`, localStorage в try/catch, пресеты «Local only (oss)»
и «oss + Pi») MUST сохраняться.

#### Scenario: частичная недоступность не блокирует запуск

- GIVEN выбраны `agw` (недоступен) и `pi` (доступен)
- WHEN форма показывает Start
- THEN видно «will run without: agw», кнопка включена, POST уходит
  только с `streams: ["pi"]`.

#### Scenario: ошибка старта перечисляет проблемы

- GIVEN POST `/api/scans` ответил `preflight-failed` с
  `details.issues`
- WHEN форма показывает ошибку
- THEN виден список issues по потокам и «Checks run again on Start»,
  общей фразы вместо списка нет.

#### Scenario: ни одного доступного потока

- GIVEN все выбранные потоки недоступны
- WHEN форма показывает Start
- THEN кнопка заблокирована с пояснением про отсутствие доступных потоков.

#### Scenario: Re-check обновляет статусы

- GIVEN статусы показаны
- WHEN нажат Re-check
- THEN уходит запрос с обходом кэша и статусы обновляются.
