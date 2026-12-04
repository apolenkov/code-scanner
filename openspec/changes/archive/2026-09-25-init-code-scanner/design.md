# Design: init-code-scanner

> **Уточнение от 2026-09-23:** Judge из раннего плана T11a отложен целиком.
> В актуальной архитектуре он не запускается; совместимость со старыми
> записями описана в `dashboard-history`. Подробности — в `proposal.md`.

## Context

См. `proposal.md` и описание шлюза в `docs/architecture.md`.
Архитектурная проверка от 2026-09-22 подтвердила выбранный каркас и выявила
проблемы, учтённые в решениях ниже: изоляцию профиля `pi`, защиту от
внедрённых инструкций, ошибки в контракте AGW (`scores:null` принимался как
`COMPLETED_MALFORMED`, `normalizeMapping` терял `type`), несоответствие
результатов Gitleaks списку Git-файлов, открытый текст секретов во временном
JSON, обработку кодировок и символических ссылок, а также повторное
сканирование файлов отчёта.

## Goals / Non-Goals

Цели — см. proposal. За рамками текущей версии: сканирование коммитов,
автоисправление и NER-контейнеры. Judge отложен целиком. Дашборд и история
сканов входят в текущий объём.

## Architecture

Onion/hex, 8 рабочих пространств:

```
apps/cli         @codescan/cli       composition root: parseArgs, preflight,
                                     wiring, exit codes
apps/viewer      @codescan/viewer    React 19 + Tailwind 4 + vite → single-file
                                     index.html (ассет для report)
apps/dashboard   @codescan/dashboard React 19 + Vite: локальная история,
                                     запуск сканов и каталог
packages/core    @codescan/core      domain/ (FileItem, Finding, Verdict,
                                     Severity — чистый, без I/O) +
                                     application/ (scan-orchestrator,
                                     fusion.service, cache.port,
                                     detector.port) +
                                     infrastructure/ (git-discovery.adapter,
                                     file-source.adapter, encoding.adapter,
                                     env-domains.adapter, config-file.adapter,
                                     custom-specs)
packages/detectors @codescan/detectors  agw/ pi/ oss/ custom/ — по
                                     index.ts-баррелу на подпакет; взаимные
                                     импорты запрещены; fio-pool в oss/
                                     (worker_threads через tinypool)
packages/report  @codescan/report    report-dir writer, remediation templates,
                                     masking
packages/history @codescan/history   sqlite-снимок прогона (findings.db внутри
                                     report-dir; центральная история — history.db)
packages/e2e     @codescan/e2e       офлайн e2e-корпус + golden-снапшоты
```

Готовые потоки, на которые оркестратор отправляет каждый файл:

```text
Git-файлы -> core: запуск выбранных готовых потоков для каждого файла
                |-> AGW ----------------------\
                |-> pi + skill ----------------+-> слияние -> отчёт
                \-> OSS: Gitleaks + FIO ------/
```

Готовых потоков три: `agw`, `pi` и `oss`; по умолчанию включены первые два.
Поток `oss` запускает две проверки — Gitleaks и FIO. Пользовательские
детекторы `command` и `http` подключаются отдельно и не входят в список
готовых проверок; их можно включить через конфиг при необходимости.

Правила границ (eslint `import-x/no-restricted-paths`): domain не импортирует
infrastructure; подпакеты detectors не импортируют друг друга, наружу только
`index.ts`; приложение собирается только в apps/cli.

## Decisions

### D1. Независимые потоки за одним портом `Detector`

```ts
type DetectorId = BuiltinDetectorId | (string & {}); // открытое объединение:
// готовые потоки "agw" | "pi" | "oss" и идентификаторы из customDetectors

interface Detector {
  readonly id: DetectorId;
  readonly version: string; // входит в кэш-ключ
  scan(input: DetectorInput): Promise<DetectorResult>;
}
```

`DetectorInput` — неизменяемый снимок файла (path, sha256, text уже в UTF-8,
метаданные). `DetectorResult` — `{findings: RawFinding[], status, diagnostics}`.
Ошибки детектора возвращаются как `status:"error"` для файла, а не
прерывают весь прогон. Отдельные процессы для потоков не нужны: `pi` и
Gitleaks уже запускаются как дочерние процессы, AGW выполняет HTTP-запросы,
а регулярные выражения ФИО — единственная CPU-нагрузка внутри Node.js и
выполняются в пуле `worker_threads` потока `oss`.

### D2. AGW-адаптер: порт с исправленным контрактом

Клиент принимает `scores:null` как валидный
ответ; mapping сохраняет `{original, placeholder, type}` (не flatten);
повторяющиеся placeholders не перезатираются; bounded retry с backoff на
429/5xx; общий deadline на create→poll→mapping; `redirect:"error"`; base URL
зафиксирован константой, переопределение только инъекцией fetch в тестах.

Восстановление позиций: mapping даёт `original` без offset → ищем `original`
в исходном тексте. Повторы сущности сопоставляются по порядку вхождений
`{{TYPE:n}}` в anonymizedText ↔ вхождениям `original` в source
(order-correspondence, проверяется canary-фикстурой). Если `original` не
найден verbatim (нормализация whitespace) — нормализованный поиск; если и он
не дал позицию — находка относится ко всему файлу, без `span`, получает
`confidence: low` и не теряется молча.

Чанкинг: файлы > `AGW_CHUNK_BYTES` (16 KiB default) режутся по границам строк
с overlap 1 KiB; находки на стыке дедуплицируются при fusion.

### D3. pi-agent: изолированный профиль, пул процессов и проверка ответа

- Изолированный профиль поставляется в репозитории:
  `packages/detectors/pi-profile/` содержит
  `settings.json` (`defaultProvider:"gateway"`, `defaultModel:"model-a"`,
  `defaultThinkingLevel:"low"`, `defaultProjectTrust:"never"`, telemetry off,
  без `packages`/`mcp`) и `models.json` (gateway provider, `$LLM_API_KEY`
  интерполяция). Использование `~/.pi/example` запрещено: его packages/mcp/
  trust:"always" расширяют поверхность атаки.
- Spawn-контракт на файл: `pi --mode json -p --no-session --no-tools
--no-extensions --no-skills --no-context-files --no-approve --thinking low
--skill <code-secret-scan-path>`; stdin = ровно одно обращение
  `/skill:code-secret-scan`, где текст файла — аргумент skill-команды в
  маркерах `<<<CODE-SCAN-FILE-BEGIN>>>`/`<<<CODE-SCAN-FILE-END>>>` (без
  `@file`, без filesystem-доступа у агента; маркеры сохраняют точную
  нумерацию строк — pi тримит аргумент skill-команды). Skill —
  repository-owned файл `src/pi/code-secret-scan.md` (`name:
code-secret-scan`, `disable-model-invocation: true`); контракт детекции
  каноничен в нём, `--append-system-prompt` не используется. env =
  allowlist (`PI_CODING_AGENT_DIR=<slim>`, `LLM_API_KEY`, `PI_OFFLINE=1`,
  `PATH`, `HOME`). Парсинг JSONL: последний `message_end` → text → strict
  JSON verdict через zod-подобный парсер.
- Anti-injection: `--no-context-files` (AGENTS.md сканируемого репо не
  попадает в контекст); вердикт untrusted — каждая заявленная находка обязана
  содержать `excerpt` + `line`, которые верифицируются по исходнику
  (line-based spans — LLM не отдаёт надёжные char offsets); невалидный
  JSON/ненайденный excerpt → находка отбрасывается, файл помечается
  `partial` diagnostics.
- Ограничения: дедлайн для каждого файла (SIGTERM→SIGKILL),
  `--pi-max-files`, ограничение размера файла, число параллельных процессов
  через `--pi-concurrency` (по умолчанию 4). Использованные токены из
  `message_end` суммируются в `summary.json`.

### D4. oss-rules: разделение проверок внутри потока

- gitleaks владеет: `credential-secret`, `internal-domain`,
  `confidentiality-marker` — corp-TOML генерируется из конфига
  (extend.useDefault + `[[rules]]` домены/маркеры).
- Внутри потока `oss` проверка регулярными выражениями в `worker_threads`
  находит `person-name` — по шаблонам
  «Фамилия И. О.» / «И. О. Фамилия» / пара «Имя Фамилия» (кириллица,
  именительный падеж), со списком исключений для слов, похожих на имена, и
  необязательным файлом известных ФИО (`--names-file`, одно ФИО на строку →
  `high`). Детектор `pi` тоже может находить ФИО; совпадения между потоками
  объединяются с указанием всех источников.
- gitleaks запускается `dir`-режимом по целевому пути; находки
  пересекаются с git-tracked множеством — untracked/ignored/node_modules
  отбрасываются. Сырой JSON gitleaks содержит исходный текст
  `Secret`/`Match` → пишется во временный файл 0600, парсится, поля Secret/
  Match немедленно маскируются, временный файл удаляется; исходные значения
  не попадают в сохраняемый отчёт без `--reveal`.
- По умолчанию ФИО определяется эвристически: совпадение с шаблоном без
  известного списка даёт `confidence: low` и отмечается в каталоге. Формы
  вроде «Иванову» в первой версии не поддерживаются.

### D5. Discovery и нормализация входа

- Источник истины — `git ls-files -s` (tracked, с режимами): mode 120000
  (symlink) → `skipped(symlink)`; mode 160000 (gitlink/submodule) →
  `skipped(submodule)`; бинарные (NUL в первых 8 KiB) → `skipped(binary)`;
  > `--max-file-bytes` (default 1 MiB) → `skipped(size)` для pi/agw, но
  > gitleaks всё равно обрабатывает (у него свой cap).
- Кодировки: сначала строгая проверка UTF-8, затем попытка декодировать
  cp1251 — кодировку старых русскоязычных файлов. Если обе попытки не удались,
  файл получает `skipped(encoding)` с диагностикой; повреждённый текст не
  принимается за корректный.
- Одинаковые файлы объединяются по SHA-256; находки относятся ко всем путям
  группы.
- Out-dir всегда исключается из discovery; default `--out` =
  `<parent-of-target>/code-scanner-report-<timestamp>` — вне дерева.

### D6. Оркестрация и параллелизм

Оркестратор выполняет проверки параллельно и ограничивает число задач в
каждом потоке: не более 8 запросов AGW, 4 процессов `pi` и
`min(cores-1, 4)` рабочих потоков для проверки ФИО. Общий параметр
`--concurrency` меняет эти пределы. Кэш `.code-scanner-cache/` хранится вне
сканируемого дерева или в каталоге отчёта; ключ включает SHA-256 файла,
версию детектора и хэш его конфигурации. Возобновляемый прогон использует
результаты из кэша.

### D7. Модель находки и отчёт

```ts
type FindingKind =
  | "person-name"
  | "internal-domain"
  | "credential-secret"
  | "confidentiality-marker"
  | "agw-entity";
type Severity = "high" | "medium" | "low";
interface Finding {
  id: string; // стабильный хэш (file+kind+line+detector)
  paths: string[]; // все пути с этим контентом
  kind: FindingKind;
  detectors: DetectorId[]; // подтверждение несколькими потоками повышает confidence
  severity: Severity;
  span?: { startLine: number; endLine: number };
  excerpt: string; // замаскирован по умолчанию
  confidence: "high" | "medium" | "low";
  detectorVersion: string;
}
```

Статус файла: `flagged | clean | error | skipped(reason)`. Базовая важность:
`credential-secret`/`confidentiality-marker` имеют базовую важность `high`,
`internal-domain` — `medium`, `person-name` и `agw-entity` — `low`.
Подтверждение потоком или списком имён повышает `confidence` и может
повысить `severity`.
Совпадающие находки (один файл, вид и пересекающиеся диапазоны строк)
объединяются; в `detectors` сохраняется полный список потоков.

Каталог отчёта содержит `index.html` (просмотрщик со встроенными данными,
работает по `file://`), `findings.json`, `summary.json` (счётчики, статусы,
расход токенов, версии, хэш конфигурации и время выполнения) и
`remediation-plan.md`. Просмотрщик позволяет отбирать файлы с находками и без
них по виду, детектору, уровню важности и папке; находки можно группировать
по этим признакам и просматривать отдельно по файлам или по одной находке.

### D8. CLI-контракт

```
code-scanner scan <path> [--out dir] [--streams agw,pi,oss]
  [--domains-file f] [--names-file f] [--max-file-bytes n]
  [--concurrency n] [--pi-concurrency n] [--pi-max-files n]
  [--agw-concurrency n] [--no-cache] [--reveal] [--no-fail]
  [--config path]
code-scanner serve <report-dir> [--port n]
```

Exit: `0` — находок нет; `1` — находки есть; `2` — инфраструктурная ошибка
(preflight/сбой пайплайна); `--no-fail` гасит `1`→`0`. Preflight до прогона:
`gitleaks --version`, `pi --version`, env-ключи включённых потоков, slim-
профиль валиден — сообщение подсказывает, какой инструмент установить или
какую переменную настроить.

Конфигурация: `code-scanner.config.json` (строгий JSON) — `--config` явно или
auto-discovery в корне сканируемого repo. Поля покрывают все runtime-knobs:
`schemaVersion`, `streams`, `concurrency.{agw,pi,ossWorkers,files}` (сколько
файлов/запросов в полёте на поток), `maxFileBytes`, `cache.{enabled,dir}`,
`domainsFile`, `namesFile`, `piMaxFiles`, `out`, `customDetectors`
(спека detector-custom). Precedence: CLI-флаг > config > default.
Неизвестные ключи и выход за диапазоны — exit 2 с именем ключа.

### D9. Безопасность самого сервиса

- Логи: только метаданные (path, kind, код ошибки, длительность,
  correlation id) — никогда контент/excerpt/секреты.
- `excerpt` маскируется центральной частью (первые/последние 2 символа);
  `--reveal` требует явного флага и записывает открытый фрагмент в отчёт.
- Дочерние процессы — только spawn с массивом аргументов (sonarjs/os-command),
  env allowlist, без shell.

### D10. Тестовая стратегия

- Unit: domain, fusion, masking, discovery (fake git output), chunking,
  position recovery (повторы, chunk boundary, emoji/CRLF/cp1251).
- Контрактные: agw — записанные ответы (scores:null, FAILED, poll-exhausted,
  malformed mapping, 429-retry); pi — fake spawn (валидный/битый JSON,
  timeout-kill, ненайденный excerpt); oss — fake gitleaks JSON + regex
  фикстуры.
- E2E: тестовый Git-репозиторий с четырьмя основными видами находок, чистыми
  файлами, повторяющимися ФИО, находкой на границе фрагмента, файлами cp1251
  и бинарными файлами, симлинком, подмодулем, большим и неотслеживаемым
  файлами, а также каталогом отчёта внутри репозитория. Подменённые детекторы
  сравниваются с эталонными `summary.json` и `findings.json`; два прогона
  дают одинаковый `findings.json`.
- Проверка на реальных сервисах (по явному запуску, не в CI):
  `pnpm test:live` отправляет синтетические контрольные данные в рабочий AGW
  и `pi` с изолированным профилем.
- Проверка защиты от подмены инструкций: враждебный AGENTS.md и инструкция
  внутри файла не должны влиять на ответ; проверяются аргументы запуска
  `--no-context-files`/`--no-tools` и отбрасывание неподтверждённых находок.

## Risks / Trade-offs

- [AGW покрывает мало сущностей] → он один из трёх источников находок;
  требования фиксируют, что отсутствие замен само по себе не доказывает
  чистоту. Проверка: контрольный запрос и контрактные фикстуры.
- [Стоимость и время `pi` на большом корпусе] → заданы лимиты D3;
  скорость и расход памяти измеряются на большом синтетическом репозитории;
  кэш сокращает повторные запросы.
- [Позиции находок AGW восстановлены неточно] → сопоставление повторов по
  порядку и запасной вариант находки для всего файла; обязательны тесты с
  кириллицей и emoji.
- [Отчёт содержит тайну] → masking default, out вне дерева, README + threat
  model с перечислением egress per stream.
- [Регулярные выражения находят лишние ФИО] → такие находки получают низкую
  уверенность; список исключений и файл известных ФИО помогают сократить шум.
- [Concurrency pi vs rate limits gateway] → дефолт 4 (эталон pi), флаг для тюнинга.

## Migration Plan

Нет существующей системы: greenfield. Порядок ввода: scaffolding → core →
detectors (oss → agw → pi по нарастанию внешнего риска) → report → cli →
e2e fixture → live canary вручную.
