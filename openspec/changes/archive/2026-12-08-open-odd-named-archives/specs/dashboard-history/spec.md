## MODIFIED Requirements

### Requirement: Управление гейтами в деталях скана

Полоса потоков в деталях скана MUST показывать у каждого потока глиф +
слово из `gates[stream]`: `running`, `ok`, `N errors`, `skipped`,
`awaiting finish`, `retrying N/M` (без попытки — просто `retrying`);
при `lastError` MUST быть одна человеческая фраза из
`model/error-words.ts` с именем потока как в остальном UI (без
особых «AGW»/«Pi»). Состояние MUST читаться словами, а не только
цветом. Строки MUST идти в порядке AGW, Pi, oss, остальные — по алфавиту,
ключ строки — имя потока; обновление гейтов MUST NOT сбрасывать фокус.
Строка без кнопок MUST NOT рендерить пустой `<p>`.

Кнопка Retry MUST быть только при `errors` с `pendingFiles` больше нуля на завершённом скане
(на `running` сервер отвечает 409; во время запроса — «Retrying…» +
`aria-busy`); при `awaiting-finish` и `retrying` кнопки Retry MUST NOT
быть (добивка — только «Finish skipped»). Кнопка Skip — только пока
скан `running` с живым локом (`interrupted` MUST скрывать Skip,
сервер без лока отвечает `not-running`), а поток `running` или
`stalled` (`stalled` клиент считает сам по `streamActivity`). Undo
MUST NOT быть: после удачного Skip строка читает `skipped` без кнопок
Retry/Skip, а «Finish skipped» появляется, когда скан завершён
(`awaiting-finish`). Повторный клик по Retry/Skip/«Finish skipped»
MUST слать один POST; кнопки MUST NOT становиться `disabled`
(иначе сбрасывается фокус). На уровне скана при `awaiting-finish`
MUST быть «Finish skipped (<потоки>: N files)». Отказ сервера MUST
показываться `role="alert"` под строкой потока
(«Retry failed: \<message\>. The gate is unchanged.»), кнопка MUST
оставаться. Пока сервер не отдал `gates` (старый сервер) кнопок MUST NOT
быть, и ничего MUST NOT ломаться. Итог скана (`model/run-outcome.ts`)
MUST учитывать `skipped`/`awaiting-finish`: чистый скан с пропущенным
потоком MUST NOT называться «Completed» и MUST NOT содержать
«with errors» — вместо него «⊘ Completed — \<поток\> skipped (N files
waiting)»; скан, где у потока есть и `errors>0`, остаётся
«Completed with errors». Управление — только мышью и клавиатурой:
все действия MUST быть нативными кнопками (Tab/Enter).

#### Scenario: строка каждого состояния

- GIVEN скан с гейтами `running`, `ok`, `errors`, `skipped`,
  `awaiting-finish`, `retrying`
- WHEN открыты детали скана
- THEN каждая строка несёт свой глиф и слово («2 errors»,
  «awaiting finish», «retrying 2/3»), у строки с `lastError` — фраза
  из словаря, а не код.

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

#### Scenario: двойной клик шлёт один POST

- GIVEN завершённый скан, гейт `agw` — `errors`
- WHEN по Retry кликнули дважды подряд
- THEN уходит один `POST /api/scans/:id/streams/agw/retry`, кнопка
  не становится `disabled`, фокус не сбрасывается. То же — для
  Skip и «Finish skipped».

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

### Requirement: Покрытие pi из истории совпадает с отчетом

Пользователь дашборда и отчета из истории MUST видеть в покрытии потока `pi` тот же статус файла,
что в `summary.json` CLI `scan`: непрочитанный файл и технический пропуск `skipped`, ошибка
`errors`. Прогон без `pi` MUST NOT добавлять файлу статус этого потока. Дозапуск `pi` на
готовом скане MUST записывать статус файла, который `pi` не получает, вместе с записью этого файла,
не дожидаясь, пока поток войдет в список потоков скана.

#### Scenario: двоичный файл с включенным pi

- **GIVEN** завершенный прогон с потоками `oss` и `pi` над текстовым и двоичным файлом
- **WHEN** покрытие читается из истории
- **THEN** у `pi` `checked: 1, skipped: 1, errors: 0`.

#### Scenario: pi дозапущен на скане с oss

- **GIVEN** скан с потоком `oss` над двоичным файлом, символической ссылкой и нечитаемым файлом
- **WHEN** из дашборда дозапускается `pi`
- **THEN** у всех трех файлов есть статус потока `pi`: пропуски `skipped`, ошибка чтения в покрытии `errors`.
