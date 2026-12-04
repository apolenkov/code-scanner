## MODIFIED Requirements

### Requirement: gitleaks по git-tracked множеству

Детектор `oss` MUST запускать `gitleaks dir <target> --report-format json`
с corp-TOML конфигом над приватной копией git-tracked множества и
пересекать результат с git-tracked множеством — находки вне tracked-файлов
MUST отбрасываться. Файл, который конвейер чтения декодирует (размер в
пределах `--max-file-bytes`, не бинарный, UTF-8 или cp1251), MUST лежать в
приватной копии декодированным текстом в UTF-8 — тем же текстом, который
получают остальные потоки. Переводы строк при этом сохраняются, поэтому
номера строк в находках gitleaks совпадают с исходным файлом. Файл,
который конвейер чтения пропускает (`size`, `binary`, `encoding`), MUST
копироваться исходными байтами: gitleaks остаётся единственным потоком,
проверяющим такие файлы. Corp-TOML MUST генерироваться из конфига прогона:
`extend.useDefault` + `[[rules]]` для internal-domain (домены из
`--domains-file`, seed: northwind.example, contoso.example, fabrikam.example) и
confidentiality-marker («коммерческая тайна», «конфиденциально», «internal
use only», «do not distribute», …).

#### Scenario: находка в untracked файле отброшена

- GIVEN gitleaks вернул finding в `tmp.env`, которого нет в git ls-files
- WHEN нормализация
- THEN находка отсутствует в результате.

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

Граница полноты: gitleaks по умолчанию пропускает пути из глобального allowlist по расширению (`.bin`, `.zip`, `.png`, `.pdf`, `.docx`, `.xlsx`, `.exe`, `.dll` и другие) и файлы с сигнатурой типа `application` (zip, gzip) независимо от содержимого. Такие файлы `oss` не проверяет; настройки allowlist не обходятся. Байт NUL сам по себе проверке не мешает.

#### Scenario: бинарный файл по-прежнему проверяется gitleaks

- GIVEN tracked-файл `blob.dat` с нулевым байтом в первых 8 KiB и ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN файл не декодируется и не проверяется потоками, работающими с текстом, но gitleaks получает его исходные байты: в результате есть находка `credential-secret` для этого пути

#### Scenario: файл с расширением из allowlist gitleaks не проверяется

- GIVEN tracked-файл `blob.bin` с такой же ASCII-строкой с секретом `AKIA…`
- WHEN scan с потоком `oss`
- THEN находки `credential-secret` для этого пути нет, и это известная граница полноты, а не дефект конвейера
