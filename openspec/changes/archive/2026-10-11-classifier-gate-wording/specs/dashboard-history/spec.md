## MODIFIED Requirements

### Requirement: Панель Tools

Панель MUST заменять строки гейтов: `<h2>Tools</h2>`, `<ul>` строк
состояния, фиксированный порядок AGW, Pi, oss (остальные потоки —
по алфавиту следом). Состояние потока MUST читаться из счётчиков, а не
из статуса скана: `waiting` (тихо и не встал), `running`, `stalled`,
`done` (settled ≥ total, ошибок нет), `failed` (settled ≥ total, проверено
0, ошибки есть), `done with errors` (settled ≥ total, есть и проверенные,
и ошибки), `stopped short` (терминал, settled < total). Всегда глиф + слово,
цвет вторичен. Строка MUST нести: полосу на всю ширину колонки
(`✓` заливка, `⊘` и `!` — штриховка), счётчики
«✓N ⊘M !K · settled N of T · R left» (`tabular-nums`),
«last result HH:MM» / «no result for N min» / «waiting for the first
result», причину ошибки словами из словаря. Под строкой Pi — подстрока
classifier gate только из `scan.piGate` («on/off (reason, from scan summary)»,
живого статуса нет). Под строкой oss — подстроки только выбранных в `request.ossTools`
подинструментов (gitleaks, fio names) с состоянием oss и честной пометкой
«via oss» (своего прогресса нет); без `ossTools` рисуются обе.
Правая колонка — пустой слот под Retry/Skip: кнопок-заглушек MUST NOT быть.
Сноска — «live via stream/poll».

#### Scenario: готовый oss не читается running

- GIVEN живой скан, `oss` 26/26 без ошибок
- WHEN рендерится панель Tools
- THEN строка oss — «✓ oss · done», а не «running».

#### Scenario: упавший AGW читается failed с причиной

- GIVEN скан, `agw` 26 ошибок `agw-auth`
- WHEN рендерится панель Tools
- THEN строка AGW — «! AGW · failed» с текстом про отозванный доступ
  и счётчиком «0 left»; итог при этом — Completed with errors, если
  остальные потоки отработали.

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

Под строкой pi MUST быть строка классификаторного гейта простыми словами: `running` —
«Classifier gate is running — files it clears skip Pi, so the scan is faster»;
`down` — «Optional classifier gate is not reachable — every file goes to Pi (slower)»; `off`/`unpinned`/`pin-mismatch` — коротко
«Optional classifier gate is off: \<reason\>». Пресеты и «Start scan» MUST учитывать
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
