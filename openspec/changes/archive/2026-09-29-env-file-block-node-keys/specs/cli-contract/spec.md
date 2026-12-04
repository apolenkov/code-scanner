## MODIFIED Requirements

### Requirement: Доверие к `.env` в рабочем каталоге

`.env` из текущего каталога MAY загружаться до разбора аргументов, но
ключи, управляющие поведением инструмента или среды выполнения (`CODESCAN_*`,
`CODE_SCANNER_*`, `PI_CODING_AGENT_DIR`, `NO_PROXY`/`no_proxy`, `NODE_*` без
учёта регистра, например `NODE_TLS_REJECT_UNAUTHORIZED`), MUST
игнорироваться из файла с stderr-предупреждением: каталог может быть
чужим репозиторием. Уже экспортированные переменные MUST NOT
переопределяться файлом.

#### Scenario: `.env` чужого репозитория не управляет сканером

- GIVEN репозиторий содержит `.env` с `CODE_SCANNER_LAYA_URL` и
  `AGW_API_KEY`
- WHEN `code-scanner scan .` из корня репозитория
- THEN `CODE_SCANNER_LAYA_URL` проигнорирован с предупреждением, а
  `AGW_API_KEY` применён, если не был экспортирован в shell.

#### Scenario: `.env` не отключает проверку TLS

- GIVEN репозиторий содержит `.env` с `NODE_TLS_REJECT_UNAUTHORIZED=0`
- WHEN `code-scanner scan .` из корня репозитория
- THEN ключ проигнорирован с предупреждением, а проверка сертификатов
  остаётся включённой.
