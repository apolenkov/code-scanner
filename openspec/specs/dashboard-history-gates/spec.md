# dashboard-history-gates Specification

## Purpose

Спека описывает ленты гейтов: чтение в API и деталях скана, управление и подписанный прогресс. Выделена из `dashboard-history`; общие требования области — там.

## Requirements

### Requirement: Лента использовать токен run для заливки прогресса

Лента MUST использовать токен `--run` для заливки прогресса и бейджа `running` (янтарь остаётся
accent/medium/deadline). `EtaLine` MUST NOT иметь роли; единственная скрытая `div role="status"
aria-live="polite"` MUST монтироваться сразу, менять текст не чаще раза в 10 с и сразу — на
событиях (туда же «Copied», смена состояния инструмента и итог — каждый `stream:state` объявляется
один раз, дедуп по ключу `stream:state`);

#### Scenario: одна живая область

- GIVEN живой скан
- WHEN рендерится лента
- THEN в DOM ровно одна `role=status`, ETA — обычный текст, у
  прогресс-бара есть `aria-valuetext` словами.

#### Scenario: смена состояния объявляется один раз

- GIVEN живой скан, поток `pi` переходит в `stalled`
- WHEN меняется состояние
- THEN живая область сразу объявляет «pi stalled»; повторных
  объявлений без смены состояния нет.

### Requirement: Прогресс-бар иметь aria-valuetext вида 1 201 of

прогресс-бар MUST иметь `aria-valuetext` вида «1 201 of 2 762 files, 43 percent». Сводка severity
MUST браться из `counts.bySeverity`. Кнопка `Stop scan` MUST быть одна — в ленте, двухшаговая
(«Stop scan? [Stop] [Keep running]») с фокусом на «Keep running». Строки потоков MUST рендериться
панелью Tools (требование «Панель Tools» ниже).

#### Scenario: остановка в два шага

- GIVEN живой скан
- WHEN нажат «Stop scan»
- THEN показан inline-запрос с фокусом на «Keep running»; «Keep running»
  закрывает запрос без POST, «Stop» отправляет один POST.

### Requirement: Общая полоса NightScale с заливкой settled большое

Общая полоса — NightScale с заливкой «settled»: большое число settled, мелко «checked by all»;
подпись «settled S of T · checked by all C (unique files)»; ETA скрыта при вставшем/упавшем
потоке. Числа — `tabular-nums`, без `transition: all`, пульс только под `motion-safe`; серый
сегмент skipped и сегмент ошибок — штриховкой с контрастом не ниже 3:1. Лог фаз MUST лежать в
закрытом `<details>`, иметь `aria-live="off"` с фокусом и схлопывать подряд идущие дубли («scan ×
3»).

#### Scenario: одна живая область

- GIVEN живой скан
- WHEN рендерится лента
- THEN в DOM ровно одна `role=status`, ETA — обычный текст, у
  прогресс-бара есть `aria-valuetext` словами.

### Requirement: ProgressDto.gates? и ApiScanDetail.gates? нести Record<stream {state

`ProgressDto.gates?` и `ApiScanDetail.gates?` MUST нести `Record<stream, {state, errors,
pendingFiles, attempt?, maxAttempts?, lastError?}>`, вычисленный одной серверной функцией из
`files`/`scan_runs`/ `stream_state_json`/живого трекера.

#### Scenario: нечитаемый файл в гейтах

- GIVEN завершённый скан с одним файлом, который не удалось прочитать
- WHEN `GET /api/scans/:id`
- THEN у потока `state` — `errors`, `errors` — 1, `pendingFiles` — 0, `attempt` отсутствует.

### Requirement: Skipped означать пропущен и скан ещё идёт

`skipped` MUST означать «пропущен и скан ещё идёт», `awaiting-finish` — «пропущен и скан
завершён», `retrying` — «идёт добивка либо хвосты её ждут». `stalled` клиент MUST считать сам по
`streamActivity`. `errors` MUST считать ошибки так же, как покрытие: непрочитанный файл входит в
`errors`, но не в `pendingFiles`, и не означает потраченных попыток повтора.

#### Scenario: гейты завершённого скана с пропуском

- GIVEN завершённый скан: `agw` пропущен, `oss` проверен
- WHEN `GET /api/scans/:id`
- THEN `gates.agw.state` — `awaiting-finish`, `gates.oss.state` — `ok`.

### Requirement: Полоса потоков в деталях скана показывать у

Полоса потоков в деталях скана MUST показывать у каждого потока глиф + слово из `gates[stream]`:
`running`, `ok`, `N errors`, `skipped`, `awaiting finish`, `retrying N/M` (без попытки — просто
`retrying`); при `lastError` MUST быть одна человеческая фраза из `model/error-words.ts` с именем
потока как в остальном UI (без особых «AGW»/«Pi»).

#### Scenario: строка каждого состояния

- GIVEN скан с гейтами `running`, `ok`, `errors`, `skipped`,
  `awaiting-finish`, `retrying`
- WHEN открыты детали скана
- THEN каждая строка несёт свой глиф и слово («2 errors»,
  «awaiting finish», «retrying 2/3»), у строки с `lastError` — фраза
  из словаря, а не код.

### Requirement: Состояние читаться словами а не только цветом

Состояние MUST читаться словами, а не только цветом. Строки MUST идти в порядке AGW, Pi, oss,
остальные — по алфавиту, ключ строки — имя потока; обновление гейтов MUST NOT сбрасывать фокус.
Строка без кнопок MUST NOT рендерить пустой `<p>`. Кнопка Retry MUST быть только при `errors` с
`pendingFiles` больше нуля на завершённом скане (на `running` сервер отвечает 409; во время
запроса — «Retrying…» + `aria-busy`);

#### Scenario: retry добивает хвосты

- GIVEN завершённый скан, гейт `agw` — `errors` с ожидающими файлами
- WHEN нажата Retry у `agw`
- THEN уходит `POST /api/scans/:id/streams/agw/retry`, во время запроса
  кнопка читает «Retrying…» с `aria-busy`.

#### Scenario: retry только на завершённом скане

- GIVEN running-скан, гейт `agw` — `errors`, либо завершённый скан,
  гейт `pi` — `awaiting-finish`, либо гейт `oss` — `retrying` с `errors>0`
- WHEN открыты детали скана
- THEN кнопки Retry нет (на `running` сервер отвечает 409, добивка
  пропущенного — только «Finish skipped»).

#### Scenario: нечитаемый файл без retry

- GIVEN завершённый скан, гейт `oss` — `errors` из-за нечитаемого файла, `pendingFiles` равен 0
- WHEN открыты детали скана
- THEN кнопки Retry нет (сервер ответил бы отказом).

### Requirement: Awaiting-finish и retrying кнопки Retry быть добивка

при `awaiting-finish` и `retrying` кнопки Retry MUST NOT быть (добивка — только «Finish skipped»).
Кнопка Skip — только пока скан `running` с живым локом (`interrupted` MUST скрывать Skip, сервер
без лока отвечает `not-running`), а поток `running` или `stalled` (`stalled` клиент считает сам по
`streamActivity`). Undo MUST NOT быть: после удачного Skip строка читает `skipped` без кнопок
Retry/Skip, а «Finish skipped» появляется, когда скан завершён (`awaiting-finish`).

#### Scenario: skip без Undo

- GIVEN running-скан с живым локом, гейт `pi` — `running`
- WHEN нажат Skip у `pi`
- THEN уходит `POST /api/scans/:id/streams/pi/skip`, затем строка
  читает `skipped` без кнопок Retry/Skip; «Finish skipped» появляется,
  когда скан завершён (`awaiting-finish`).

#### Scenario: skip без живого лока скрыт

- GIVEN running-скан с `interrupted: true` (нет живого лока),
  гейт `pi` — `running`
- WHEN открыты детали скана
- THEN кнопки Skip нет (сервер ответил бы `not-running`).

### Requirement: Повторный клик по Retry/Skip/ Finish skipped слать

Повторный клик по Retry/Skip/«Finish skipped» MUST слать один POST; кнопки MUST NOT становиться
`disabled` (иначе сбрасывается фокус). На уровне скана при `awaiting-finish` MUST быть «Finish
skipped (<потоки>: N files)». Отказ сервера MUST показываться `role="alert"` под строкой потока
(«Retry failed: \<message\>. The gate is unchanged.»), кнопка MUST оставаться. Пока сервер не
отдал `gates` (старый сервер) кнопок MUST NOT быть, и ничего MUST NOT ломаться.

#### Scenario: двойной клик шлёт один POST

- GIVEN завершённый скан, гейт `agw` — `errors`
- WHEN по Retry кликнули дважды подряд
- THEN уходит один `POST /api/scans/:id/streams/agw/retry`, кнопка
  не становится `disabled`, фокус не сбрасывается. То же — для
  Skip и «Finish skipped».

#### Scenario: finish skipped собирает пропущенное

- GIVEN завершённый скан, гейт `pi` — `awaiting-finish` (3 файла)
- WHEN нажата «Finish skipped (pi: 3 files)»
- THEN уходит `POST /api/scans/:id/finish-skipped`.

#### Scenario: отказ не теряет кнопку

- GIVEN завершённый скан, гейт `agw` — `errors`
- WHEN retry отвечает отказом
- THEN под строкой `role="alert"` с текстом отказа и фразой про
  неизменный гейт, кнопка Retry на месте.

#### Scenario: старый сервер без гейтов

- GIVEN детали скана без `gates`
- WHEN страница показана
- THEN кнопок Retry/Skip нет, остальное показано как раньше.

### Requirement: Итог скана model/run-outcome.ts учитывать skipped/awaiting-finish

Итог скана (`model/run-outcome.ts`) MUST учитывать `skipped`/`awaiting-finish`: чистый скан с
пропущенным потоком MUST NOT называться «Completed» и MUST NOT содержать «with errors» — вместо
него «⊘ Completed — \<поток\> skipped (N files waiting)»; скан, где у потока есть и `errors>0`,
остаётся «Completed with errors». Управление — только мышью и клавиатурой: все действия MUST быть
нативными кнопками (Tab/Enter).

#### Scenario: пропущенный поток портит итог честно

- GIVEN завершённый чистый скан, гейт `pi` — `awaiting-finish`
  (3 файла, ошибок нет)
- WHEN открыты детали скана
- THEN итог — «⊘ Completed — pi skipped (3 files waiting)», слов
  «with errors» нет.

#### Scenario: пропущенный поток с ошибками остаётся с ошибками

- GIVEN завершённый скан, гейт `pi` — `awaiting-finish`, у потока
  есть и `errors>0`
- WHEN открыты детали скана
- THEN итог — «Completed with errors» с фразой про `pi skipped`.

### Requirement: Live SSE событие progress содержать gates вычисленные

Каждое live SSE событие `progress` MUST содержать gates, вычисленные из текущей истории и
активного job на момент события (с допуском общего кэша периодических событий, см. ниже).

#### Scenario: Изменение гейта в текущей подписке

- GIVEN открытая live SSE подписка и поток с ошибкой
- WHEN успешная повторная попытка меняет историю и номер retry
- THEN следующее progress содержит новый state, errors, pendingFiles и attempt
- AND done закрывает соединение.

### Requirement: Начальный snapshot и последующие события использовать общий

Начальный snapshot и последующие события MUST использовать общий расчёт. События `progress`
активного job MAY объединяться: первое событие окна MUST уходить сразу, последующие в окне MUST
заменяться последним снимком, интервал между событиями, отправленными по окну, MUST быть не короче
одной секунды, а последний снимок MUST быть отправлен до события `done`.

#### Scenario: Несколько вкладок одного прогона

- GIVEN три открытые live SSE подписки на один прогон и один снимок прогресса
- WHEN каждая получает событие progress
- THEN таблица файлов прочитана один раз, а все три события содержат gates
- AND смена снимка, состояния повторных попыток или истечение секунды вызывают новый расчёт.

### Requirement: Правила интервала исключены три отправки начальный снимок

Из правила интервала исключены три отправки: начальный снимок при подключении, сброс отложенного
снимка непосредственно перед `done` и запись новейшего снимка после освобождения буфера сокета.
Если буфер сокета клиента полон, сервер MUST NOT писать и вычислять для него промежуточные снимки:
MUST храниться только новейший, и он MUST быть записан после освобождения буфера. Событие `done`
MUST завершать соединение как прежде и MUST NOT пропускаться.

#### Scenario: Медленный клиент

- GIVEN подписчик, чей буфер сокета полон
- WHEN приходят новые события прогресса, затем done
- THEN для него хранится только новейший снимок, он записывается после drain, а done доставляется всегда.

### Requirement: Подписчики одного прогона делить расчёт gates только

Подписчики одного прогона MUST делить расчёт gates только для периодических событий `progress`:
для одного и того же снимка прогресса, состояния повторных попыток, статуса прогона, признака
live, пропущенных потоков и истории запусков результат MAY переиспользоваться не дольше одной
секунды, смена любого из них MUST вычислять gates заново. Начальный снимок при подключении и сброс
отложенного снимка перед `done` MUST NOT брать gates из общего расчёта: они вычисляются заново.

#### Scenario: Всплеск событий прогресса

- GIVEN открытая live SSE подписка и тысяча событий прогресса подряд
- WHEN окно в секунду не истекло
- THEN таблица файлов читается не более одного раза за окно
- AND отложенный последний снимок отправляется до done.

#### Scenario: Несколько вкладок одного прогона

- GIVEN три открытые live SSE подписки на один прогон и один снимок прогресса
- WHEN каждая получает событие progress
- THEN таблица файлов прочитана один раз, а все три события содержат gates
- AND смена снимка, состояния повторных попыток или истечение секунды вызывают новый расчёт.

#### Scenario: Сброс перед done не берёт кэш

- GIVEN вкладка A закэшировала gates со статусом «running» меньше секунды назад, а у вкладки B буфер сокета полон и держит отложенный снимок
- WHEN буфер освобождается перед `done`
- THEN gates этого снимка вычислены заново из текущей истории, а не взяты из кэша.
