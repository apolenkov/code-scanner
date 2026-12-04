## ADDED Requirements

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
