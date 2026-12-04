# dashboard-history Specification (delta 2026-10-05-dashboard-run-form)

## Purpose

Дельта P2 к спеке центральной истории и дашборда: проверка доступности
потоков до старта, честная форма, файловый знаменатель прогресса,
отдельные состояния gitleaks/FIO по файлам без миграции и честный итог
в списке истории. Русская проза, проверяемые MUST-контракты.

## ADDED Requirements

### Requirement: Проверка доступности потоков до старта

`GET /api/streams?check=1` MUST быть авторизованным
маршрутом под общим guard и MUST возвращать тот же
`{options: StreamOption[]}` с заполненными `preflight`/`toolPreflight`
из `runPreflight`: сначала `oss`, затем остальные потоки. `reason` MUST называть
только имена переменных и origin, без префикса `preflight:`, без значений
ключей, без URL целиком и без путей вне `piProfileDir`. Результат MUST
кэшироваться на 30 с на процесс; таймаут MUST отдавать
«could not check», поток при этом MUST оставаться выбираемым
с предупреждением. Без `check=1` маршрут MUST отдавать старый
статический ответ. Проверка git сюда MUST NOT входить (ею владеет
стартовый гейт `target-not-git`): git-проблемы из `runPreflight` MUST
всегда отфильтровываться из `reason`. AGW MUST NOT пинговаться с авторизацией.

#### Scenario: недоступный AGW выключен до старта

- GIVEN `ui` без `AGW_API_KEY`, дашборд открыт на New scan
- WHEN форма запрашивает `GET /api/streams?check=1`
- THEN AGW снят и disabled, под ним имена `AGW_API_KEY` и `AGW_USER_ID`,
  пресет «Local only (oss)» запускает oss.

#### Scenario: URL с недоступным потоком снимается с пометкой

- GIVEN открыт URL с `streams=agw`, проверка говорит `agw.ok=false`
- WHEN форма применяет доступность
- THEN AGW снят, видна подпись «deselected: unavailable».

#### Scenario: заданный ключ не проверен до старта

- GIVEN все потоки доступны по проверке, ключ AGW задан, но неверен
- WHEN форма показывает AGW
- THEN видна нейтральная подпись «credentials are checked when the scan
  starts», платного ping нет, после старта `agw-auth` объясняется
  словарём.

### Requirement: Честная форма New scan

Форма MUST NOT отмечать недоступные потоки по умолчанию; Start MUST NOT
врать: все выбранные недоступны — кнопка объясняет и не отправляет
(отправляется только runnable); часть недоступна — видно
«will run without: …». Красный текст прошлого POST MUST очищаться при
любом изменении формы и при новом запросе; ошибка старта MUST быть
списком `details.issues` по потокам плюс «Checks run again on Start»
с фокусом на первую ошибку. Форма MUST запоминать последний выбор
в localStorage (всё в try/catch, работает без него) и по умолчанию
использовать его, иначе — только доступные. После скана с `agw-auth`
на всех файлах форма MUST предупреждать «AGW failed to sign in in your
last scan» и не отмечать AGW по умолчанию. Пресеты MUST быть
«Local only (oss)» и «oss + Pi»; рядом с заголовком MUST быть `Re-check`;
при загрузке MUST быть «Checking tools…» с `aria-busy`.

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

### Requirement: details.issues в preflight-failed

Ответ `preflight-failed` MUST нести `details.issues` со списком проблем
по потокам, каждая issue MUST уходить в `options.warn`. Форма MUST
рисовать список, а не общую фразу.

#### Scenario: проблемы видны и в логе, и в форме

- GIVEN скан стартует без `AGW_API_KEY` и `AGW_USER_ID`
- WHEN preflight падает
- THEN ответ содержит `issues` с обоими именами, warn вызван на каждую,
  форма показывает обе строки.

### Requirement: files в ProgressDto

`ProgressDto` MUST нести необязательное `files` — число файлов, на
которые считаются счётчики потоков (сумма путей групп + read-скипы).
Сервер MUST вести его через `ScanProgress`/`progress_json`/`ui-job`/
`central-run-progress`/`ui-foreign-run`; старые снимки без `files`
MUST читаться. Клиентский тип, guard и строгий `contract-sync.test.ts`
MUST быть синхронны. Нет `files` — клиент MUST вести себя как в P1
(знаменатель `total` с clamp).

#### Scenario: завершённый oss не стоит на нуле

- GIVEN скан на 25 группах и 26 файлах, `oss` проверил 26 файлов
- WHEN клиент считает settled с `files=26`
- THEN общая полоса показывает settled по файлам, а не 0% по группам.

### Requirement: Отдельные gitleaks и FIO по файлам без миграции

`ApiFileRow` MUST нести необязательное `tools`
(`{gitleaks?: state, fio?: state}`), выведенное из имеющихся
`streams.oss` + выбранных инструментов, без новой колонки
БД: состояние инструментов MUST тождественно совпадать с `streams.oss`
(`checked`/`skipped`/`error` — оба так же); `oss` нет в строке — `tools`
нет. Ошибка одного движка роняет строку целиком (детектор отбрасывает
вывод второго), поэтому split вида «gitleaks error, fio checked» MUST NOT
рисоваться никогда — причину несёт `errorCode`. Невыбранный инструмент MUST отсутствовать (unselected). Клиентский
тип, guard и `contract-sync.test.ts` MUST быть синхронны. Чипы файлов
и шапка инспектора MUST читать свои состояния, иначе — честный «via
oss»; панель Tools MUST показывать отдельные счётчики по файлам,
иначе — «via oss».

#### Scenario: упавший движок роняет оба чипа

- GIVEN файл с `streams.oss=error`, `errorCode=oss-gitleaks-spawn`
- WHEN дашборд рисует чипы
- THEN gitleaks `!` и FIO `!`, без «via oss», причина читается
  из `errorCode`.

### Requirement: Честный итог в списке истории

`ApiScanSummary` MUST нести покрытие по потокам
(checked/skipped/errors на поток, как в деталях скана), посчитанное
из строк файлов. Список MUST использовать ту же функцию итога
(`model/run-outcome.ts`), что детали: скан с упавшим потоком MUST
показывать «▲ Completed with errors» или «✕ Nothing was checked»,
а не зелёный «completed». Без `coverage` (старый сервер) список MUST
показывать сырой статус. Логика итога MUST NOT дублироваться.

#### Scenario: упавший AGW честен в истории

- GIVEN скан `completed`, `agw` errors на 26 файлах, `oss` checked 26
- WHEN открыт список истории
- THEN бейдж «▲ Completed with errors», а не «✓ completed».

## MODIFIED Requirements

### Requirement: Снимок живого прогресса в истории

Запись прогресса в историю MUST сохранять в `scans.progress_json` снимок
`{"perStream": {<поток>: {checked, skipped, errors}}, "streamActivity":
{<поток>: <epoch ms>}, "files": <число файлов>}` целиком, в том же UPDATE
с проверкой владельца — без `json_patch`. Снимок MUST содержать только
ключи потоков и числа: пути, выдержки и свободный текст там MUST NOT
храниться. `files` — число файлов, на которые считаются счётчики потоков
(сумма путей групп + read-скипы). Метка
`streamActivity[<поток>]` MUST обновляться только при изменении тройки
счётчиков потока целиком (перебалансировка при неизменной сумме — тоже
движение); поток без движения метки не получает, у потока без записи её
нет. `reopenScan` MUST обнулять `progress_json`: возобновлённый прогон
старт с чистого снимка. Строки с `progress_json = NULL` MUST читаться как
«снимка нет».

#### Scenario: счётчики потоков сохраняются в историю

- GIVEN прогон пишет прогресс со счётчиками потоков
- WHEN событие записано
- THEN чтение строки скана возвращает `perStream` и `streamActivity`.

#### Scenario: файловый знаменатель сохраняется в историю

- GIVEN прогон на 25 группах и 26 файлах
- WHEN событие прогресса записано
- THEN чтение строки скана возвращает `files=26`.

#### Scenario: поток без движения не получает метку

- GIVEN прогон, где поток `pi` ни разу не сдвинул счётчики
- WHEN записаны все события прогресса
- THEN в `streamActivity` записи для `pi` нет.

#### Scenario: возобновление очищает снимок прогресса

- GIVEN завершённый скан с записанным `progress_json`
- WHEN выполняется `reopenScan`
- THEN `progress_json` обнуляется, устаревшие метки не переживают resume.
