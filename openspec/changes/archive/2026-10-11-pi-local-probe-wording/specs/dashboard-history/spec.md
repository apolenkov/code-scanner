## MODIFIED Requirements

### Requirement: Проверка доступности потоков до старта

`GET /api/streams?check=1` MUST быть авторизованным маршрутом под общим
guard, MUST требовать заголовок `X-Codescan-Request: 1` (без него — 403:
запрос запускает пробы и ходит в AGW с ключом пользователя, а простой
кросс-сайтовый GET не несёт Origin, поэтому при `--no-auth` одного
guard мало; статический ответ без `check=1` заголовка не требует) и MUST возвращать `{options: StreamOption[], gate?: GateStatus}`.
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
- Pi: программа, ключ `LLM_API_KEY` и файлы профиля проверяются локально,
  без сети; доступность хоста модели MUST NOT проверяться (отдельного
  дешёвого локального признака нет, сетевая проверка не вводится);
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

#### Scenario: проверка без маркерного заголовка отклонена

- GIVEN `ui --no-auth`, запрос приходит со стороннего сайта без заголовка
  `X-Codescan-Request: 1`
- WHEN запрошен `GET /api/streams?check=1&fresh=1`
- THEN ответ 403, проб и вызовов AGW нет; с заголовком ответ прежний.
