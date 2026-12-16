# dashboard-history-context Specification

## Purpose

Спека описывает показ контекста строки по явному запросу: эндпоинт и карточку на клиенте. Выделена из `dashboard-history`; общие требования области — там.

## Requirements

### Requirement: Контекст строки по явному запросу

`GET /api/scans/:id/context?path=<путь>&line=<n>&end=<m>` MUST отдавать окно строк файла из блоба
коммита скана (`git cat-file blob <headSha>:<path>`, окна `[line-3, end+3]`; `end` необязателен,
`m ≤ n + 12`). Параметр `radius` (полуширина окна, по умолчанию 3, максимум 5) MAY заменять `end`
для одиночной строки; `end` и `radius` вместе MUST отклоняться.

#### Scenario: запрос окна строк

- GIVEN скан с файлом в манифесте и валидные `path` и `line`
- WHEN запрошен контекст с `radius` или `end`
- THEN окно строк ограничено `[line-3, end+3]`, `radius` заменяет `end` только для одиночной строки, а вместе они отклоняются.

### Requirement: Строки и заголовки ответа контекста

Каждая строка ответа MUST содержать номер, текст не длиннее 400 code points (`truncated: true` при
обрезке) и MUST заменять управляющие и bidi-символы видимым маркером без сдвига длины в code
points. Ответ 200: `{hit: {start, end}, hitLine, fileSha, lines: [{n, text, truncated}]}`, где
`fileSha` — sha256 декодированного текста. Ответ MUST нести `Cache-Control: no-store` и
`X-Content-Type-Options: nosniff`.

#### Scenario: успешный ответ 200

- GIVEN скан с файлом в манифесте и валидные `path`, `line`
- WHEN запрошен `GET /api/scans/:id/context` с заголовком `X-Codescan-Request: 1`
- THEN ответ 200 с `hit`, `hitLine`, `fileSha`, `lines`; заголовки `Cache-Control: no-store` и `X-Content-Type-Options: nosniff`.

### Requirement: Порядок проверок контекста и запрет утечки строк

Порядок проверок (каждый отказ — JSON-конверт без побочных эффектов):

```text
1. Контекст выключен (`--no-auth`, токен пуст) → 403 `auth-required`; `GET /api/health` MUST отдавать `{ok: true, context: boolean}`, и при `context: false` UI MUST NOT показывать кнопку.
2. Нет заголовка `X-Codescan-Request: 1` (защита от кросс-сайтового чтения через навигацию) → 403 `forbidden`. Общий guard (Host/Origin/токен) применяется как у всех маршрутов.
3. Скан не найден → 404; у записи нет `headSha` → 503 `context-unavailable`.
4. Путь невалиден (`..`, абсолютный, NUL, пустые сегменты) или `line`/`end`/`radius` не целые в границах → 422 `invalid-request`.
5. Путь отсутствует в `scan_manifest` этого скана либо его mode не файловый (симлинк, gitlink) → 404 `not-found`: ответ MUST NOT различать «нет файла» и «чужой путь».
6. Basename пути в списке отказа (секретные типы файлов) → 422 `context-refused`, без текста файла.
7. Второй параллельный запрос → 503 `context-busy` с `Retry-After: 1` (проверяется до лимита, отклонённый запрос в окно лимита не попадает).
8. Больше 30 запросов в минуту на процесс → 429 `rate-limited`.
9. Чтение только через `spawn` без shell массивом аргументов, с пином `core.fsmonitor=false`, окружением по allowlist, кэпом вывода 1 МиБ и таймаутом 10 с (SIGKILL). Переполнение кэпа → 422 `context-too-large`; любая другая ошибка git → 503 `context-unavailable`.
10. `decodeFile` как в скане: бинарный или нераспознанный файл → 422 `context-binary`.
11. sha256 декодированного текста не совпал с sha256 манифеста (когда записан) → 409 `context-mismatch`: номера строк не совпадают с тем, что видел скан.
12. `line`/`end` вне диапазона строк файла → 422 `invalid-request`.
```

Содержимое строк MUST NOT попадать в БД, отчёты, `findings.json`/SARIF, SSE, экспорт, логи и
ответы других эндпоинтов — только в ответ этого эндпоинта. Путь и строки MUST NOT логироваться.
Манифест читается только этого скана; запись никуда не производится.

#### Scenario: --no-auth выключает контекст

- GIVEN сервер запущен с `--no-auth`
- WHEN запрошен контекст или `GET /api/health`
- THEN контекст отвечает 403 `auth-required`, а health отдаёт
  `{ok: true, context: false}`.

#### Scenario: путь вне манифеста неотличим от отсутствующего

- GIVEN скан с манифестом из одного файла
- WHEN запрошен контекст пути, отсутствующего в манифесте
- THEN ответ 404 `not-found` одинаковой формы во всех случаях.

#### Scenario: изменённый файл честно отдаёт mismatch

- GIVEN блоб коммита скана отличается от текста, который видел скан
  (sha256 не совпал)
- WHEN запрошен контекст
- THEN ответ 409 `context-mismatch`, строк файла в ответе нет.

#### Scenario: секретный файл не показывается

- GIVEN путь с basename `.pem` или `.env.local` есть в манифесте скана
- WHEN запрошен контекст
- THEN ответ 422 `context-refused` без текста файла.

#### Scenario: параллельный запрос отклоняется

- GIVEN один запрос контекста ещё читает блоб
- WHEN приходит второй запрос контекста
- THEN второй отвечает 503 `context-busy` с `Retry-After: 1`.

#### Scenario: превышение лимита запросов

- GIVEN процесс обработал 30 запросов контекста за минуту
- WHEN приходит следующий запрос
- THEN ответ 429 `rate-limited` без текста файла.

### Requirement: Карточка контекста строки на клиенте

Кнопка «Show in context» (`aria-expanded`, `aria-controls`, `aria-keyshortcuts="c"`, фокус не
уходит) MUST запрашивать окно строк `GET /api/scans/:id/context` с заголовком `X-Codescan-Request:
1` через `DashboardApi.context(scanId, path, line, radius)`. Ответ проверяется guard `asContext`,
хранится только в памяти компонента (без `localStorage`, URL и кэша), устаревший ответ
игнорируется, сворачивание карточки, смена файла/скана и размонтирование MUST удалять контекст из
DOM.

#### Scenario: сворачивание удаляет контекст из DOM

- GIVEN загруженное окно контекста
- WHEN карточка сворачивается
- THEN текста строк нет в DOM.

### Requirement: Порядок проверок тексты

Порядок проверок и тексты: `context:false` в `/api/health` → кнопки нет, строка «Context is off…».
High severity или `credential-secret` → inline-подтверждение «This line may contain a live secret.
Show it on screen? [Show line] [Cancel]» с фокусом на Cancel, до «Show line» запрос MUST NOT
уходить и в DOM нет ни байта контекста. `422` `context-refused` → «Not shown: key and credential
files are never displayed here…», кнопка исчезает для этой находки.

#### Scenario: без контекста кнопки нет

- GIVEN дашборд с `--no-auth` (`GET /api/health` отвечает `context: false`)
- WHEN открыт инспектор файла
- THEN кнопки «Show in context» нет, видна строка «Context is off…».

#### Scenario: high не грузится без подтверждения

- GIVEN находка severity high
- WHEN карточка раскрывается
- THEN запрос не уходит до нажатия «Show line», текста строк нет в DOM.

### Requirement: Строка Found загрузки

```text
Остальные коды → понятные английские тексты с действием (`context-mismatch`, `context-too-large`, `auth-required`, 404, 429), «Try again» только для 503.
```

```text
Состояния: idle с подписью «Reads lines A–B from your repository. Nothing is saved.»; loading «Reading…» (`aria-busy`, скелет 7 строк `motion-safe:animate-pulse` после 150 мс); loaded «Hide context» + live «Context loaded, N lines».
```

```text
Окно — `<figure role="group">` с `<ol>`: номера `aria-hidden` + `user-select:none` (не копируются), `white-space:pre-wrap`, `translate="no"`; строка находки — полоса 3 px, глиф ▶, `aria-current`, скрытый текст «finding line», окно маски — `<mark>` (подчёркивание + 600, не только цвет), совпадение ищется клиентом по code points, иначе подсвечивается только строка; `truncated` → «… (line truncated)»; подпись «This line is read from your repository and is not stored».
```

```text
Токены `--code-bg`/`--code-hit` в обеих темах, контраст ink ≥ 4.9:1.
```

```text
Клавиатура списка находок (обработчик на контейнере, не `document`): `j`/`k` — фокус по `<summary>`, `c` — контекст текущей карточки, Esc — закрыть контекст с фокусом на кнопке; без модификаторов, вне редактируемых полей, без конфликта с `g`+буква и `/`.
```

Строка «Found» после загрузки контекста MUST показывать само значение, когда окно маски (начало +
конец + длина N по code points) однозначно находится в строке находки: ровно одно совпадение в
строках спана находки, границы строк у многострочного span MUST учитываться (поиск идёт по каждой
строке отдельно, склейка строк через перевод строки MUST NOT давать совпадение).

#### Scenario: проверка

- WHEN выполняется действие
- THEN Строка «Found» после загрузки контекста MUST показывать…

### Requirement: Тогда строке Found вместо

Тогда в строке «Found» вместо маски показывается само значение (`<code>`, перенос длинного через
`wrap-anywhere`) и пометка «read from your repository, not stored». Когда совпадения нет или оно
не одно, остаётся маска и добавляется «exact value not isolated — see the highlighted line».
Короткие значения (длина маски ≤ 8 или без длины) MUST оставаться полностью скрытыми («short
value, fully hidden»).

#### Scenario: однозначное значение показывается в строке Found

- GIVEN находка low с маской `Ба…В. [13]` и загруженное окно, где строка
  находки содержит ровно одно окно маски по code points
- WHEN окно загружено
- THEN в строке «Found» вместо маски показано само значение в `<code>`
  и пометка «read from your repository, not stored».

#### Scenario: два совпадения оставляют маску

- GIVEN загруженное окно, где окно маски находится в строке находки дважды
- WHEN окно загружено
- THEN в строке «Found» остаётся маска и показан текст «exact value not
  isolated — see the highlighted line», сырое значение в строке «Found» отсутствует.

### Requirement: Значение жить состоянии

Значение MUST жить только в состоянии компонента: не в `localStorage`, URL, логах и DOM закрытой
карточки; сворачивание карточки, смена файла и смена находки MUST сбрасывать значение из DOM.
Смена файла/скана MUST также очищать сессионный кэс контекста этой сессии просмотра файла.

#### Scenario: сворачивание удаляет значение из DOM

- GIVEN в строке «Found» показано однозначное значение
- WHEN карточка сворачивается
- THEN значения нет в DOM, видна маска.

### Requirement: Раскрытие карточки

Раскрытие карточки MUST автоподгружать контекст для severity low и medium, когда `health.context
=== true`, вид находки не `credential-secret` и файл не в списке отказа: запрос уходит без клика
по кнопке после раскрытия. Для high и `credential-secret` автоподгрузка MUST NOT выполняться — как
сейчас: кнопка и подтверждение ДО запроса. Ответ 422 `context-refused` при автоподгрузке MUST
показываться как сейчас (текст отказа без строк, кнопка исчезает для этой находки).

#### Scenario: секретный файл не показывается

- GIVEN находка в файле из серверного списка отказа (например `.pem`)
- WHEN запрошен контекст
- THEN показан отказ без текста строк, кнопка для этой находки исчезла.

#### Scenario: high требует подтверждения до запроса

- GIVEN находка severity high
- WHEN открыта карточка
- THEN до нажатия «Show line» запрос не уходит и текста строк нет в DOM;
  «Cancel» возвращает кнопку, фокус стоял на «Cancel».

#### Scenario: low автоподгружается при раскрытии

- GIVEN находка severity low, `health.context === true`, вид не
  `credential-secret`
- WHEN карточка раскрывается
- THEN запрос контекста уходит без клика по кнопке.

### Requirement: Закрытая карточка делать

Закрытая карточка MUST NOT делать запросов и MUST NOT содержать контекста в DOM (инвариант S5).
Клиент MUST выполнять не более одного запроса контекста за раз: при быстром раскрытии нескольких
карточек раскрытие и загрузка идут по очереди через клиентскую очередь без шторма. Повторное
раскрытие MUST NOT перезапрашивать уже загруженное в этой сессии просмотра файла: сессионный кэш в
памяти компонента отдаёт окно без нового запроса, при смене файла и размонтировании кэш MUST
очищаться.

#### Scenario: проверка

- WHEN выполняется действие
- THEN Закрытая карточка MUST NOT делать запросов и MUST NOT…
