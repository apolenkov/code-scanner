# Spec: dashboard-history

## MODIFIED Requirements

### Requirement: Проверка доступности потоков до старта

`GET /api/streams?check=1` MUST быть авторизованным маршрутом под общим
guard и MUST возвращать `{options: StreamOption[], gate?: GateStatus}`.
Каждый `preflight`/`toolPreflight` MUST нести `state: ok | unavailable |
unknown`, одну человеческую фразу `reason` на английском и `checkedAt`
(время проверки). Совместимость: `ok: true` означает выбираемый поток
(`ok` или `unknown`), `ok: false` — недоступный; новые поля опциональны
для старых серверов.

Проверки MUST идти параллельно, потолок страницы около 20 секунд,
медленный поток MUST NOT блокировать остальные. В полёте MUST быть
не больше одной проверки; результат MUST кэшироваться на 5 минут
в памяти процесса; `check=1&fresh=1` MUST обходить кэш. Таймауты MUST
быть везде: AGW и Pi — жёстко, гейт — из существующего пробника.

- AGW MUST проверяться одним минимальным авторизованным вызовом через
  существующий AGW-клиент (текст «ping», без нового HTTP-клиента и без
  копии auth-логики): без ключа — `unavailable` «No AGW key is set»;
  401/403 — `unavailable` с единой фразой из общего источника
  (та же, что в словаре клиента); сеть или таймаут — `unknown`
  «Could not reach AGW».
- Pi: программа, профиль и доступность хоста модели проверяются локально;
  честного дешёвого живого вызова нет — при пройденных локальных
  проверках MUST возвращаться `unknown` «Pi is installed but a live
  answer is only confirmed when a scan runs», а не `ok`.
- oss MUST проверяться per-tool как сейчас (gitleaks `--version`,
  fio-имена доступны).
- `gate` MUST собираться существующими `probePiGate` и
  `resolvePiGateDefault` (третьего пробника нет): `state` — одно из
  `running | down | off | unpinned | pin-mismatch`, плюс короткий `reason`
  и опциональный короткий хэш `revision`. Токен гейта и URL MUST NOT
  попадать в ответ, логи и сообщения.
- `reason` MUST называть только имена переменных и origin, без значений
  ключей, без URL целиком и без путей вне `piProfileDir`. Проверка git
  сюда MUST NOT входить: git-проблемы MUST всегда отфильтровываться.
  Без `check=1` маршрут MUST отдавать старый статический ответ.

#### Scenario: недоступный AGW выключен до старта

- GIVEN `ui` без `AGW_API_KEY`, дашборд открыт на New scan
- WHEN форма запрашивает `GET /api/streams?check=1`
- THEN AGW снят и disabled, под ним «No AGW key is set»,
  пресет «Local only (oss)» запускает oss.

#### Scenario: URL с недоступным потоком снимается с пометкой

- GIVEN открыт URL с `streams=agw`, проверка говорит `agw.state=unavailable`
- WHEN форма применяет доступность
- THEN AGW снят, видна подпись «deselected: unavailable».

#### Scenario: заданный ключ не проверен до старта

- GIVEN ключ AGW задан, но сервис отвечает 401/403
- WHEN форма запрашивает `GET /api/streams?check=1`
- THEN AGW недоступен с фразой «AGW rejected the credentials — access
  may have been removed or the key expired»; neutral-подписи
  «credentials are checked when the scan starts» нет.

#### Scenario: сеть до AGW недоступна — поток выбираем с предупреждением

- GIVEN ключ задан, но AGW не отвечает (сеть или таймаут)
- WHEN форма запрашивает проверку
- THEN AGW остаётся выбираемым со статусом `unknown` «Could not reach AGW».

#### Scenario: Pi честно неизвестен

- GIVEN программа Pi и профиль на месте
- WHEN форма запрашивает проверку
- THEN Pi выбираем со статусом `unknown` и фразой про подтверждение
  живого ответа только прогоном.

#### Scenario: повтор в пределах кэша не бьёт в сервисы

- GIVEN проверка только что прошла
- WHEN форма запрашивает `GET /api/streams?check=1` без `fresh=1`
- THEN ответ отдан из памяти (до 5 минут), новых внешних вызовов нет.

#### Scenario: Re-check обходит кэш

- GIVEN кэш свеж
- WHEN запрошен `check=1&fresh=1`
- THEN проверки выполнены заново.

### Requirement: Честная форма New scan

Форма MUST при открытии автоматически запускать проверку и показывать
у каждого потока строку статуса: «checking…», затем «available»,
«unavailable: \<reason\>» (снят, disabled) или «unknown: \<reason\>»
(выбираем с предупреждением). Фраза «credentials are checked when the
scan starts» MUST отсутствовать. Флаг «AGW rejected in scan #…» из
localStorage MUST использоваться только как запасной, когда живая
проверка вернула `unknown`; источником правды MUST быть живая проверка.

Под строкой pi MUST быть строка гейта Kev простыми словами: `running` —
«Kev gate is running — files it clears skip Pi, so the scan is faster»;
`down` — «Kev gate is not running — every file goes to Pi (slower).
Start it with kev-start»; `off`/`unpinned`/`pin-mismatch` — коротко
«Kev gate is off: \<reason\>». Пресеты и «Start scan» MUST учитывать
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
