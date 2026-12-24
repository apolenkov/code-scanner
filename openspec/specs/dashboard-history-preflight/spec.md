# dashboard-history-preflight Specification

## Purpose

Спека описывает форму запуска скана и проверку доступности потоков и инструментов до старта. Выделена из `dashboard-history`; общие требования области — там.

## Requirements

### Requirement: Панель Tools

Панель MUST заменять строки гейтов: `<h2>Tools</h2>`, `<ul>` строк состояния, фиксированный
порядок AGW, Pi, oss (остальные потоки — по алфавиту следом). Состояние потока MUST читаться из
счётчиков, а не из статуса скана: `waiting` (тихо и не встал), `running`, `stalled`, `done`
(settled ≥ total, ошибок нет), `failed` (settled ≥ total, проверено 0, ошибки есть), `done with
errors` (settled ≥ total, есть и проверенные, и ошибки), `stopped short` (терминал, settled <
total).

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

### Requirement: Стиль строк состояния потока

Всегда глиф + слово, цвет вторичен. Строка MUST нести: полосу на всю ширину колонки (`✓` заливка,
`⊘` и `!` — штриховка), счётчики «✓N ⊘M !K · settled N of T · R left» (`tabular-nums`), «last
result HH:MM» / «no result for N min» / «waiting for the first result» (когда есть что сообщить),
причину ошибки словами из словаря.

#### Scenario: строка потока говорит о результатах

- WHEN идёт скан и пользователь смотрит строку потока
- THEN видны состояние и «settled N of T»; у застывшего — «no result for N min», иначе
  «last result HH:MM» или у ожидающего «waiting for the first result», иначе фразы нет.

### Requirement: Подстроки инструментов oss в панели

Под строкой oss — подстроки только выбранных в `request.ossTools` подинструментов (gitleaks, fio
names): со счётчиками по файлам, а без них — с состоянием oss и честной пометкой «via oss»; без `ossTools`
рисуются обе. Правая колонка — пустой слот под Retry/Skip: кнопок-заглушек MUST NOT быть. Сноска —
«live via stream/poll».

#### Scenario: под oss только выбранные инструменты

- GIVEN в запросе `ossTools: ["gitleaks"]`
- WHEN открыта панель потоков
- THEN под oss лишь gitleaks: `✓N ⊘M !K` или «via oss»; без `ossTools` их две.

### Requirement: Словарь plain-word причин ошибок

Словарь `model/error-words.ts` MUST давать на каждый код из `SAFE_DIAGNOSTIC_CODES` запись `{what,
why, fix, scope}` (`setup | transient | file | internal`), называя только имена переменных
окружения; тест MUST проверять покрытие каждого кода allowlist (копия allowlist заморожена в тесте
— набор из core не экспортируется). Неизвестный код MUST давать безопасный запасной текст с именем
кода.

#### Scenario: каждый код allowlist имеет формулировку

- GIVEN копия allowlist в тесте словаря
- WHEN запускается тест покрытия
- THEN каждый код разрешается в непустые what/fix, а неизвестный код —
  в запасной текст с именем кода.

### Requirement: Фраза ошибки agw-auth

`agw-auth` MUST звучать как отозванный доступ («access to AGW may have been removed or the key
expired. Choose other streams or ask for access.») и MUST NOT говорить «key missing». Группы
Problem spots MUST строиться по паре (поток, код) и сортироваться `setup > transient > file >
internal`, затем по числу файлов.

#### Scenario: agw-auth читается как отозванный доступ

- GIVEN есть файлы, не проверенные с кодом `agw-auth`
- WHEN пользователь смотрит Problem spots
- THEN настройка идёт первой; `agw-auth` — доступ отозван или ключ истёк.

### Requirement: Глифы, чипы инструментов и инспектор файла

НАЙДЕНО: `▲` high, `◆` medium, `○` low (без изменений). НЕ СМОГ ПРОВЕРИТЬ: `!` (`sev-medium`,
слово «couldn't check»). `✕` остаётся только у упавшего скана/итога. Строка каждого файла MUST
нести чипы (см. требование «Секции «Problem spots» и «Tree» в деталях скана»); порядок групп находок и `WORST_RANK` не
меняются — находки не скрываются, `!` рисуется рядом.

#### Scenario: «не смог проверить» отличается от находки

- GIVEN один инструмент не смог проверить файл, в котором есть находки других
- WHEN пользователь смотрит строку файла
- THEN рядом с находками стоит `!` «couldn't check», сами находки не скрываются.

### Requirement: Шапка файла и чипы в инспекторе

Шапка файла в инспекторе MUST показывать те же чипы и при ошибке — пояснение «What it means»
словами из словаря (поток, what, why, fix, чип кода). `aria-label` чипа — «Инструмент: состояние».

#### Scenario: файл с упавшим AGW читается однозначно

- GIVEN файл, который `agw` не смог проверить (`agw-auth`), остальные
  потоки чистые
- WHEN открыты дерево и инспектор файла
- THEN в строке — чипы с `!` у AGW и `✓` у остальных, в инспекторе —
  «What it means» про отозванный доступ; `✕` в строке нет.

### Requirement: Проверка доступности потоков до старта

`GET /api/streams?check=1` MUST быть авторизованным маршрутом под общим guard, MUST требовать
заголовок `X-Codescan-Request: 1` (без него — 403: запрос запускает пробы и ходит в AGW с ключом
пользователя, а простой кросс-сайтовый GET не несёт Origin, поэтому при `--no-auth` одного guard
мало; статический ответ без `check=1` заголовка не требует) и MUST возвращать `{options:
StreamOption[]}`.

#### Scenario: недоступный AGW выключен до старта

- GIVEN `ui` без `AGW_API_KEY`, дашборд открыт на New scan
- WHEN форма запрашивает `GET /api/streams?check=1`
- THEN AGW снят и disabled, под ним «No AGW key is set»,
  пресет «Local only (oss)» запускает oss.

#### Scenario: повтор в пределах кэша не бьёт в сервисы

- GIVEN проверка только что прошла
- WHEN форма запрашивает `GET /api/streams?check=1` без `fresh=1`
- THEN ответ отдан из памяти (до 5 минут), новых внешних вызовов нет.

#### Scenario: проверка без маркерного заголовка отклонена

- GIVEN `ui --no-auth`, запрос приходит со стороннего сайта без заголовка
  `X-Codescan-Request: 1`
- WHEN запрошен `GET /api/streams?check=1&fresh=1`
- THEN ответ 403, проб и вызовов AGW нет; с заголовком ответ прежний.

### Requirement: Поля state, reason и checkedAt проверки

Каждый `preflight`/`toolPreflight` MUST нести `state: ok | unavailable | unknown`, одну
человеческую фразу `reason` на английском и `checkedAt` (время проверки). Совместимость: `ok:
true` означает выбираемый поток (`ok` или `unknown`), `ok: false` — недоступный; новые поля
опциональны для старых серверов. Проверки MUST идти параллельно, потолок страницы около 20 секунд,
медленный поток MUST NOT блокировать остальные.

#### Scenario: зависшая проверка даёт unknown

- GIVEN ключ и адрес AGW заданы, но AGW не отвечает
- WHEN запрошен `GET /api/streams?check=1`
- THEN не позже чем через 15 секунд у `agw` `state: "unknown"`, `ok: true` и `checkedAt`.

### Requirement: Кэш и таймауты проверки потоков

В полёте MUST быть не больше одной проверки; результат MUST кэшироваться на 5 минут в памяти
процесса; `check=1&fresh=1` MUST обходить кэш. Таймауты MUST быть везде: AGW и Pi — жёстко.

#### Scenario: Re-check обходит кэш

- GIVEN кэш свеж
- WHEN запрошен `check=1&fresh=1`
- THEN проверки выполнены заново.

### Requirement: Проверка доступности AGW

- AGW MUST проверяться одним минимальным авторизованным вызовом через существующий AGW-клиент (текст «ping», без нового HTTP-клиента и без копии auth-логики): без ключа — `unavailable` «No AGW key is set»; 401/403 — `unavailable` с единой фразой из общего источника (та же, что в словаре клиента); сеть или таймаут — `unknown` «Could not reach AGW».

#### Scenario: сеть до AGW недоступна — поток выбираем с предупреждением

- GIVEN ключ задан, но AGW не отвечает (сеть или таймаут)
- WHEN форма запрашивает проверку
- THEN AGW остаётся выбираемым со статусом `unknown` «Could not reach AGW».

### Requirement: Локальная проверка Pi без сети

- Pi: программа, ключ `LLM_API_KEY` и файлы профиля проверяются локально, без сети; доступность хоста модели MUST NOT проверяться (отдельного дешёвого локального признака нет, сетевая проверка не вводится); честного дешёвого живого вызова нет — при пройденных локальных проверках MUST возвращаться `unknown` «Pi is installed but a live answer is only confirmed when a scan runs», а не `ok`.
- oss MUST проверяться per-tool как сейчас (gitleaks `--version`, fio-имена доступны).

#### Scenario: заданный ключ не проверен до старта

- GIVEN ключ AGW задан, но сервис отвечает 401/403
- WHEN форма запрашивает `GET /api/streams?check=1`
- THEN AGW недоступен с фразой «AGW rejected the credentials — access
  may have been removed or the key expired»; neutral-подписи
  «credentials are checked when the scan starts» нет.

#### Scenario: Pi честно неизвестен

- GIVEN программа Pi и профиль на месте
- WHEN форма запрашивает проверку
- THEN Pi выбираем со статусом `unknown` и фразой про подтверждение
  живого ответа только прогоном.

### Requirement: Безопасность строки reason

- `reason` MUST называть только имена переменных и origin, без значений ключей, без URL целиком и без путей вне `piProfileDir`. Git проверяет старт скана: эта проверка MUST NOT его запускать, зависший git MUST NOT задерживать ответ. Без `check=1` маршрут MUST отдавать старый статический ответ.

#### Scenario: URL с недоступным потоком снимается с пометкой

- GIVEN открыт URL с `streams=agw`, проверка говорит `agw.state=unavailable`
- WHEN форма применяет доступность
- THEN AGW снят, видна подпись «deselected: unavailable».

### Requirement: Честная форма New scan

Форма MUST при открытии автоматически запускать проверку и показывать у каждого потока строку
статуса: «checking…», затем «available», «unavailable: \<reason\>» (снят, disabled) или «unknown:
\<reason\>» (выбираем с предупреждением). Фраза «credentials are checked when the scan starts»
MUST отсутствовать. Флаг «AGW rejected in scan #…» из localStorage MUST использоваться только как
запасной, когда живая проверка вернула `unknown`; источником правды MUST быть живая проверка.

#### Scenario: частичная недоступность не блокирует запуск

- GIVEN выбраны `agw` (недоступен) и `pi` (доступен)
- WHEN форма показывает Start
- THEN видно «will run without: agw», кнопка включена, POST уходит
  только с `streams: ["pi"]`.

### Requirement: Статус доступности oss

Статус `oss` MUST быть `available` только когда подтверждён хотя бы один инструмент; если ни один
не подтверждён, а часть проверок не уложилась в потолок времени, статус — `unknown`, а не
`available`. Пресеты и «Start scan» MUST учитывать результат: недоступные потоки не выбираются;
если runnable пуст — Start заблокирован с понятным пояснением. Плашка про pin MUST быть одной
понятной фразой без `modelRevision`/`routeFingerprint`/`--config` в основном тексте плюс
`<details>` «How to pin».

#### Scenario: ни одного доступного потока

- GIVEN все выбранные потоки недоступны
- WHEN форма показывает Start
- THEN кнопка заблокирована с пояснением про отсутствие доступных потоков.

### Requirement: Кнопка Re-check и доступность статусов

«Re-check» MUST запускать проверку заново с обходом кэша. Статусы MUST читаться текстом, а не
только цветом; результат проверки MUST объявляться через `aria-live="polite"`; клавиатурное
управление MUST NOT ломаться. Остальное поведение (runnable-фильтр Start, очистка ошибки старта,
список `details.issues`, localStorage в try/catch, пресеты «Local only (oss)» и «oss + Pi») MUST
сохраняться.

#### Scenario: ошибка старта перечисляет проблемы

- GIVEN POST `/api/scans` ответил `preflight-failed` с
  `details.issues`
- WHEN форма показывает ошибку
- THEN виден список issues по потокам и «Checks run again on Start»,
  общей фразы вместо списка нет.

#### Scenario: Re-check обновляет статусы

- GIVEN статусы показаны
- WHEN нажат Re-check
- THEN уходит запрос с обходом кэша и статусы обновляются.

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

### Requirement: Выбор доступных инструментов после повторной проверки

Клиент MUST исключать из отправляемого набора OSS-инструменты, которые повторная проверка отметила недоступными, сохраняя выбранные доступные инструменты.

#### Scenario: Часть инструментов стала недоступна

- **WHEN** Re-check сообщает недоступность выбранного gitleaks при доступном выбранном fio
- **THEN** checkbox gitleaks выключен, а Start отправляет только fio
