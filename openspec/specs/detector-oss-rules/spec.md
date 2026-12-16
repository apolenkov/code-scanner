# detector-oss-rules Specification

## Purpose

Спека описывает поток `oss`: gitleaks-проверки по git-tracked множеству, корпоративные домены и маркеры, а также гигиену промежуточных артефактов.

Соседние capability той же области: `detector-oss-rules-fio`, `detector-oss-rules-archives`, `detector-oss-rules-runtime`.

## Requirements

### Requirement: Детектор oss запускать gitleaks dir <target> report-format

Детектор `oss` MUST запускать `gitleaks dir <target> --report-format json` с corp-TOML конфигом над приватной копией git-tracked множества и пересекать результат с git-tracked множеством — находки вне tracked-файлов MUST отбрасываться.

#### Scenario: находка в untracked файле отброшена

- GIVEN gitleaks вернул finding в `tmp.env`, которого нет в git ls-files
- WHEN нормализация
- THEN находка отсутствует в результате.

- Переводы строк при этом сохраняются, поэтому номера строк в находках gitleaks совпадают с исходным файлом.

#### Scenario: cp1251-файл с грифом

- GIVEN tracked-файл `sql/pkg.pkb` в cp1251, третья строка которого —
  комментарий «Для служебного пользования»
- WHEN scan с потоком `oss`
- THEN в результате есть находка `confidentiality-marker` с правилом
  `corp-confidentiality-marker`, путём `sql/pkg.pkb` и `startLine: 3`.

#### Scenario: UTF-8-файл проверяется как раньше

- GIVEN tracked-файл в UTF-8 с BOM и переводами строк CRLF, содержащий гриф
  «конфиденциально» на второй строке и ключ на четвёртой
- WHEN scan с потоком `oss`
- THEN находки `confidentiality-marker` (`startLine: 2`) и
  `credential-secret` (`startLine: 4`) присутствуют, как и до изменения.

#### Scenario: текст под именем, похожим на архив

- GIVEN tracked-файлы `app.browser.js`, `user.zipcode.ts` и `build.target.json` с секретом, в том числе в cp1251 и размером больше `--max-file-bytes`
- WHEN scan с потоком `oss`
- THEN у каждого есть находка `credential-secret` с его путем

### Requirement: Файл который конвейер чтения декодирует размер в

Файл, который конвейер чтения декодирует (размер в пределах `--max-file-bytes`, не бинарный, UTF-8
или cp1251), MUST лежать в приватной копии декодированным текстом в UTF-8 — тем же текстом,
который получают остальные потоки. Файлы `.bin`, `.pdb`, `.gltf`, `.svg` до 1 МиБ без такой
сигнатуры и контейнеры `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`, `.whl`, `.nupkg`, `.tgz`
проверяются благодаря переименованию в приватной копии. векторный `.svg` до 1 МиБ проверяется
после переименования.

#### Scenario: бинарный файл с расширением .bin проверяется через переименование

- GIVEN tracked-файл `blob.bin` размером до 1 МиБ без сигнатуры типа `application` в начале, с ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN в результате есть находка `credential-secret` с путём `blob.bin`

- Не проверяются также архивы глубже 2 (результат сохраняется, диагностика `oss-gitleaks-incomplete` указывает на это) и неархивные файлы больше 1 МиБ с расширением из allowlist.

### Requirement: Файл который конвейер чтения пропускает size binary

Файл, который конвейер чтения пропускает (`size`, `binary`, `encoding`), MUST копироваться
исходными байтами: gitleaks остаётся единственным потоком, проверяющим такие файлы. Если имя копии
похоже на архив (см. «Архивы в gitleaks и защита от распаковки-бомбы»), gitleaks читает ее только
как архив. Байт NUL сам по себе проверке не мешает. Растровые картинки и шрифты не
переименовываются, поэтому не проверяются; Повреждённый или зашифрованный контейнер (не zip) молча
пропускается.

#### Scenario: контейнер docx проверяется через переименование

- GIVEN tracked-файл `docs/x.docx` (zip) со словом-секретом в `word/document.xml`
- WHEN scan с потоком `oss`
- THEN в результате есть находка с путём `docs/x.docx`, а не `docs/x.docx.zip`

### Requirement: Corp-TOML генерироваться из конфига прогона extend.useDefault +

Corp-TOML MUST генерироваться из конфига прогона: `extend.useDefault` + `[[rules]]` для
internal-domain (домены из `--domains-file`, seed: northwind.example, contoso.example,
fabrikam.example) и confidentiality-marker («коммерческая тайна», «конфиденциально», «internal use
only», «do not distribute», …). В приватной копии MAY меняться только имя файла (содержимое, права
и проверки файловой системы остаются прежними): gitleaks выбирает распаковщик и применяет
allowlist по имени.

#### Scenario: cp1251-файл с грифом

- GIVEN tracked-файл `sql/pkg.pkb` в cp1251, третья строка которого —
  комментарий «Для служебного пользования»
- WHEN scan с потоком `oss`
- THEN в результате есть находка `confidentiality-marker` с правилом
  `corp-confidentiality-marker`, путём `sql/pkg.pkb` и `startLine: 3`.

### Requirement: Такой файл лежать в приватной копии дважды

Такой файл MUST лежать в приватной копии дважды: под этим именем исходными байтами, без
перекодирования, и второй копией под именем, не похожим на архив, — декодированным текстом, а если
файл не декодируется, то исходными байтами. Это действует для файлов любого размера. расширение из
allowlist в имени обходится только переименованием приватной копии, а сигнатуру типа `application`
переименование не обходит, поэтому настоящий `.dll` (всегда с `MZ`) не переименовывается и не
проверяется.

#### Scenario: файл с сигнатурой application не проверяется под любым именем

- GIVEN tracked-файл `lib.bin`, начинающийся с `MZ`, с ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN находки `credential-secret` для этого пути нет, и это известная граница полноты: переименование не обходит сигнатуру

### Requirement: Вторая копия лежать там куда не может

Вторая копия MUST лежать там, куда не может попасть ни один tracked-путь, а ее находки

#### Scenario: UTF-8-файл проверяется как раньше

- GIVEN tracked-файл в UTF-8 с BOM и переводами строк CRLF, содержащий гриф
  «конфиденциально» на второй строке и ключ на четвёртой
- WHEN scan с потоком `oss`
- THEN находки `confidentiality-marker` (`startLine: 2`) и
  `credential-secret` (`startLine: 4`) присутствуют, как и до изменения.

### Requirement: Относиться к tracked-пути

MUST относиться к tracked-пути.

#### Scenario: бинарный файл по-прежнему проверяется gitleaks

- GIVEN tracked-файл `blob.dat` с нулевым байтом в первых 8 KiB и ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN файл не декодируется и не проверяется потоками, работающими с текстом, но gitleaks получает его исходные байты: в результате есть находка `credential-secret` для этого пути

### Requirement: Файлы docx xlsx pptx odt jar war

Файлы `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`, `.whl`, `.nupkg` MUST получать суффикс
`.zip`, файл `.tgz` Граница полноты: gitleaks 8.30.1 по умолчанию пропускает пути из глобального
allowlist по расширению (растровые картинки `.png`, `.jpg`, `.gif`, шрифты `.woff`, `.woff2`,
`.ttf`, `.pdf`, `.exe` и другие) и любой файл, первые байты которого дают сигнатуру типа
`application` (PE `MZ`, ELF, zip, gzip и подобные), независимо от имени и содержимого; Такие файлы
`oss` не проверяет.

#### Scenario: бинарный файл по-прежнему проверяется gitleaks

- GIVEN tracked-файл `blob.dat` с нулевым байтом в первых 8 KiB и ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN файл не декодируется и не проверяется потоками, работающими с текстом, но gitleaks получает его исходные байты: в результате есть находка `credential-secret` для этого пути

#### Scenario: файл с расширением из allowlist gitleaks не проверяется

- GIVEN tracked-файл `doc.pdf` с ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN находки `credential-secret` для этого пути нет, и это известная граница полноты, а не дефект конвейера

#### Scenario: сжатый файл без нулевых байтов

- GIVEN tracked-файл `bundle.br` с секретом внутри, в сжатых байтах которого нет нулевых
- WHEN scan с потоком `oss`
- THEN секрет найден и отнесен к `bundle.br`

### Requirement: Получать имя tar.gz а файлы bin pdb

MUST получать имя `.tar.gz`, а файлы `.bin`, `.pdb`, `.gltf`, `.svg` размером до 1 МиБ
включительно

#### Scenario: бинарный файл с расширением .bin проверяется через переименование

- GIVEN tracked-файл `blob.bin` размером до 1 МиБ без сигнатуры типа `application` в начале, с ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN в результате есть находка `credential-secret` с путём `blob.bin`

### Requirement: Получать суффикс codescan.txt

MUST получать суффикс `.codescan.txt`.

#### Scenario: находка в untracked файле отброшена

- GIVEN gitleaks вернул finding в `tmp.env`, которого нет в git ls-files
- WHEN нормализация
- THEN находка отсутствует в результате.

### Requirement: Картинки шрифты dll и неархивные файлы больше

Картинки, шрифты, `.dll` и неархивные файлы больше 1 МиБ MUST NOT переименовываться.

#### Scenario: текст под именем, похожим на архив

- GIVEN tracked-файлы `app.browser.js`, `user.zipcode.ts` и `build.target.json` с секретом, в том числе в cp1251 и размером больше `--max-file-bytes`
- WHEN scan с потоком `oss`
- THEN у каждого есть находка `credential-secret` с его путем

### Requirement: Путь находки возвращаться к tracked-имени

Путь находки MUST возвращаться к tracked-имени;

#### Scenario: UTF-8-файл проверяется как раньше

- GIVEN tracked-файл в UTF-8 с BOM и переводами строк CRLF, содержащий гриф
  «конфиденциально» на второй строке и ключ на четвёртой
- WHEN scan с потоком `oss`
- THEN находки `confidentiality-marker` (`startLine: 2`) и
  `credential-secret` (`startLine: 4`) присутствуют, как и до изменения.

### Requirement: Два tracked-пути которые после переименования занимают одно

два tracked-пути, которые после переименования занимают одно имя (`x.docx` и `x.docx.zip`), MUST
считаться коллизией с диагностикой `oss-gitleaks-stage-collision`. `.rar` он не заявляет. Конфиг
gitleaks не меняется;

#### Scenario: два файла с одним текстом под разными именами

- GIVEN tracked-файлы `app.browser.js` и `server.js` с одинаковым текстом с секретом
- WHEN scan с потоком `oss`
- THEN оба пути входят в находку `credential-secret`

### Requirement: Разделение обязанностей внутри OSS-потока

Внутри потока `oss` Gitleaks MUST проверять `credential-secret`,
`internal-domain` и `confidentiality-marker`; регулярные выражения MUST
проверять `person-name`. Между этими двумя проверками не должно быть
повторяющихся правил. Другие потоки (`agw` и `pi`) могут независимо искать
находки тех же видов; совпадения между потоками объединяются общими
правилами модели находок.

#### Scenario: нет дублей на одном спане

- GIVEN `oss` и `pi` нашли один внутренний домен на одном диапазоне строк
- WHEN результаты объединяются
- THEN остаётся одна находка `internal-domain` с обоими источниками в
  `detectors`.

### Requirement: Репозиторий не подавляет собственные находки

Сканируемый репозиторий недоверен: он MUST NOT скрывать находки gitleaks.
Детектор MUST запускать gitleaks с `--ignore-gitleaks-allow` и MUST
раскладывать отслеживаемые файлы в подкаталог корня сканирования так, чтобы
`.gitleaksignore` репозитория не оказался в корне источника gitleaks.
Подавление допустимо только из доверенного `--config`.

#### Scenario: .gitleaksignore и gitleaks:allow не скрывают находки

- GIVEN отслеживаемый `.gitleaksignore` с отпечатком находки и строка с
  комментарием `gitleaks:allow`
- WHEN запуск потока `oss`
- THEN обе находки присутствуют в результате.

### Requirement: Сбой одного движка не скрывает находки другого

Если в потоке `oss` один движок отработал, а другой завершился ошибкой, детектор MUST вернуть читателю отчета находки отработавшего движка вместе с ошибкой и ее кодом. Файл MUST получать вердикт `error`. Такой результат MUST NOT записываться в кэш и считаться проверенным при resume.

#### Scenario: секрет и дедлайн ФИО в одном файле

- **GIVEN** Gitleaks нашел секрет в файле, а FIO-задача этого файла превысила дедлайн или воркер упал
- **WHEN** scan
- **THEN** находка секрета есть в отчете, файл `error` с кодом `oss-fio-timeout` или `oss-fio-worker`, код выхода `1`.

#### Scenario: ФИО и сбой Gitleaks

- **GIVEN** проверка ФИО нашла имя, а прогон Gitleaks завершился ошибкой
- **WHEN** scan
- **THEN** находка `person-name` есть в отчете, файл `error` с кодом ошибки Gitleaks.

### Requirement: Находки по всем путям одинаковых файлов

Gitleaks 8.30.1 по умолчанию не читает часть путей по имени, например `package-lock.json` и все под
`node_modules/`. Когда он читает хотя бы один путь группы одинаковых файлов, его находки MUST попадать в
результат группы независимо от того, какой путь первый и какой прогон заполнил кэш. Файл, все пути
которого gitleaks не читает, им не проверяется.

#### Scenario: пропускаемое имя стоит первым

- **GIVEN** `package-lock.json` и `zeta.json` с одинаковым текстом с секретом
- **WHEN** `scan` с потоком `oss`
- **THEN** есть находка с обоими путями, код выхода `1`.

#### Scenario: кэш заполнен пропускаемым именем

- **GIVEN** прогон видел только `package-lock.json` с секретом
- **WHEN** следующий прогон с тем же кэшем видит `zeta.json` с тем же текстом, один или вместе с `package-lock.json`
- **THEN** секрет найден.
