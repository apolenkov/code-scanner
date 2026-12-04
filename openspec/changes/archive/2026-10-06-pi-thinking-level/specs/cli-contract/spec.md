# Spec: cli-contract

## MODIFIED Requirements

### Requirement: Доверие к файлу конфигурации

Авто-обнаруженный `code-scanner.config.json` внутри сканируемого
репозитория MUST считаться недоверенным вводом: применяются только
`schemaVersion`, `concurrency` и `cache.enabled`; все прочие ключи
(`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`,
`customDetectors`, `pi`, `piBatch`, `piBatchMaxFiles`,
`piBatchMaxInputTokens`, `piThinking`, `piGate`, `domainsFile`, `namesFile`, `out`,
`cache.dir`) MUST игнорироваться, а проигнорированные ключи MUST
перечисляться в stderr-предупреждении. Эти ключи MUST применяться только из
файла, заданного явным `--config <path>`. Удалённые ключи `laya`, `piMode`
и `piTriageThreshold` в авто-обнаруженном файле MUST игнорироваться с тем
же предупреждением и MUST NOT давать ошибку: чужой репозиторий с
устаревшим конфигом остаётся сканируемым. Недоверенный конфиг MUST NOT
направлять данные сканера (смена endpoint'ов, custom http-детекторы, адрес
гейта-классификатора), MUST NOT включать небезопасный удалённый HTTP и
MUST NOT переключать режимы проверки, влияющие на совместное представление
файлов сервису — включённый по умолчанию пакетный режим `pi` (`piBatch` и
его границы), уровень рассуждения `pi` (`piThinking`: слабее уровень — выше
риск пропуска) и гейт-классификатор (`piGate`) недоверенный файл не может ни
включить, ни выключить, ни перенастроить.

#### Scenario: враждебный конфиг репозитория обрезан

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `customDetectors` (kind `command`/`http`), `out`, `piBatch`, `piGate`,
  `domainsFile`, `cache.dir` и устаревшие `laya`, `piMode`
- WHEN `code-scanner scan .` без `--config`
- THEN привилегированные ключи проигнорированы, stderr перечисляет их,
  ни одна команда из конфига не запускается и гейт не включается;
  допустимые ключи в файле, переданном через `--config`, применяются
  полностью, а удалённые `laya`, `piMode` и `piTriageThreshold` в нём
  завершают команду кодом 2.

#### Scenario: недоверенный файл не выключает пакетный режим

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piBatch:false` (и/или переназначенными `piBatchMaxFiles`,
  `piBatchMaxInputTokens`)
- WHEN `code-scanner scan .` без `--config`
- THEN режим и границы разрешаются по встроенным значениям и доверенным
  источникам — пакетный режим остаётся включённым с границами по
  умолчанию, ключи перечислены в stderr-предупреждении.

#### Scenario: репозиторий не включает гейт

- GIVEN в целевом репозитории `code-scanner.config.json` с
  `piGate.url`
- WHEN `code-scanner scan .` без `--config`
- THEN гейт выключен, адрес не используется, `piGate` перечислен в
  stderr-предупреждении; тот же файл через `--config` применяет гейт.
