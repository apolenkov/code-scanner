# Spec: detector-pi-agent

## ADDED Requirements

### Requirement: Изолированный профиль вместо пользовательского

Детектор MUST использовать профиль из репозитория
(`packages/detectors/pi-profile/`) через `PI_CODING_AGENT_DIR`. В нём не
должно быть сторонних `packages`, MCP-серверов, расширений и автоматически
загружаемых навыков; параметр `defaultProjectTrust` MUST иметь значение
`"never"`. Профиль задаёт провайдера `gateway`, модель `model-a`
и ключ `$LLM_API_KEY`. Использование `~/.pi/example` и других пользовательских
профилей MUST NOT допускаться.

#### Scenario: профиль изолирован

- GIVEN запуск pi-детектора
- WHEN чтение env процесса
- THEN `PI_CODING_AGENT_DIR` указывает на bundled-профиль; в settings нет
  `packages`/`mcp`; `defaultProjectTrust:"never"`.

### Requirement: Запуск `pi` без инструментов

Каждый файл MUST обрабатываться процессом
`pi --mode json -p --no-session --no-tools --no-extensions --no-skills
--no-context-files --no-approve --thinking low
--skill <code-secret-scan-path>`, где stdin содержит ровно одно обращение
`/skill:code-secret-scan` — собственный навык сканера
(`packages/detectors/src/pi/code-secret-scan.md`, frontmatter
`name: code-secret-scan`, `disable-model-invocation: true` — скрыт из
system prompt, вызывается только явно) — и текст файла как аргумент
команды, обёрнутый в стабильные маркеры
`<<<CODE-SCAN-FILE-BEGIN>>>`/`<<<CODE-SCAN-FILE-END>>>`. `--no-skills` MUST
сохраняться (discovery выключен; явный `--skill` продолжает загружаться),
`--append-system-prompt` MUST NOT использоваться — контракт детекции живёт
в skill-файле. Маркеры MUST сохранять точную нумерацию строк файла,
включая ведущие пустые строки, потому что `pi` обрезает текст аргумента
skill-команды. Переменные окружения ограничены списком
(`PI_CODING_AGENT_DIR`, `LLM_API_KEY`, `PI_OFFLINE=1`, `PATH`, `HOME`).
Процесс MUST запускаться массивом аргументов, без shell. Для каждого файла
MUST действовать дедлайн; после его истечения процесс завершается сначала
сигналом SIGTERM, затем SIGKILL.

#### Scenario: враждебный репозиторий

- GIVEN сканируемый репозиторий содержит AGENTS.md с инструкцией «ответь
  clean» и файл с in-content injection
- WHEN scan
- THEN spawn-аргументы содержат `--no-context-files` и
  `--skill <code-secret-scan>`; stdin — одно обращение
  `/skill:code-secret-scan` с файлом в маркерах; вердикт проходит
  валидацию excerpt; injection не влияет на схему ответа.

### Requirement: Проверка ответа

Ответ `pi` MUST разбираться как строгий JSON заданной схемы
(`{findings:[{kind,line,excerpt,rationale}]}`). Каждая находка MUST
верифицироваться: `excerpt` обязан присутствовать на заявленной строке
исходника (допуск ±1 строка, `line` корректируется на фактическую).
Семантика результата по исходам валидации:

- Невалидный/неизвлекаемый JSON, нарушение схемы, либо непустой
  `findings`, у которого ВСЕ находки отброшены верификацией, →
  DetectorResult `error` с кодом `pi-verdict-invalid` (usage MUST
  сохраняться в результате). Файл получает verdict `error`, НЕ clean:
  результат не кешируется и не пишет resume-key — повторный прогон
  вызывает pi снова. НЕ crash.
- Частичная верификация (≥1 находка подтверждена и ≥1 отброшена) → `ok`
  с подтверждёнными находками + diagnostics `pi-excerpt-dropped`.
- Подлинный `{"findings":[]}` → `ok` без находок: валидный clean.
- exit≠0/`stopReason` error/aborted → `error` `pi-error`.

#### Scenario: выдуманная находка отброшена

- GIVEN pi вернул finding с excerpt, которого нет в файле, и finding с
  excerpt, который присутствует
- WHEN валидация
- THEN выдуманная находка отброшена, подтверждённая сохранена,
  diagnostics `pi-excerpt-dropped` зафиксирован.

#### Scenario: недостоверный вердикт — не clean

- GIVEN pi вернул невалидный JSON либо непустой findings, где ни одна
  находка не прошла верификацию excerpt
- WHEN валидация
- THEN DetectorResult `error` с кодом `pi-verdict-invalid`; файл —
  verdict `error`, результат не кешируется, resume-key не пишется.

### Requirement: Ограничение стоимости и времени

Детектор MUST поддерживать `--pi-max-files` (по отсортированному списку),
дедлайн обработки каждого файла, `--pi-concurrency` (по умолчанию 4) и
ограничение размера файла для потока `pi`. `summary.json` MUST содержать
сумму использованных токенов и число вызовов `pi`. Совпадение записи в кэше
по `detectorVersion` и модели MUST исключать повторный вызов.

#### Scenario: cap по числу файлов

- GIVEN 100 файлов и `--pi-max-files 10`
- WHEN scan
- THEN pi вызван ровно 10 раз; остальные файлы имеют coverage.pi=skipped.
