## ADDED Requirements

### Requirement: Строка ERR в логе gitleaks означает неполную проверку

Любая строка уровня ERR в логе gitleaks MUST означать, что часть входа не проверена. Остальные файлы MUST оставаться проверенными и MUST NOT получать диагностику `oss-gitleaks-incomplete`.

#### Scenario: ERR называет обычный файл

- **GIVEN** ERR-строка называет staged-путь `src/a.ts`
- **WHEN** scan без находок
- **THEN** `src/a.ts` — `error` с кодом `oss-gitleaks-incomplete`, остальные файлы без ошибки, код выхода `3`

### Requirement: Адресация ERR по staged-пути и сохранение находок

Если строка называет staged-путь, ошибку `oss-gitleaks-incomplete` MUST получать этот путь: для записи архива `x.tar.gz!big.zip` — внешний архив `x.tar.gz`, для обычного файла — сам файл. Находки, полученные до ошибки, MUST сохраняться. Результат MUST NOT кэшироваться.

#### Scenario: вложенный архив крупнее предела файла

- **GIVEN** в логе есть `ERR could not copy archive file path=repo/x.tar.gz!big.zip`, а в прогоне есть `x.tar.gz`, `other.zip` и `plain.txt`
- **WHEN** scan без находок
- **THEN** `x.tar.gz` — `error` с кодом `oss-gitleaks-incomplete`, `other.zip` и `plain.txt` — `ok`, диагностика только у `x.tar.gz`, код выхода `3`

### Requirement: ERR без разобранного пути и WRN о глубине архива

Если ERR-строка не называет staged-путь, путь не разобран или подходит нескольким файлам, ошибку MUST получать каждый архивный файл прогона, а если архивов нет — каждый файл прогона. Строка WRN о глубине архива MUST NOT давать эту ошибку.

#### Scenario: ERR без имени файла

- **GIVEN** в логе есть ERR-строка без `path=`
- **WHEN** scan без находок
- **THEN** каждый архив прогона — `error` с кодом `oss-gitleaks-incomplete`, код выхода `3`
