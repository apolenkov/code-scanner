# Как добавить еще один детектор

Два маршрута подключения нового открытого детектора.

## Ещё один открытый детектор: честный ответ

Подключается — двумя маршрутами. Общий конвейер (маскирование, слияние,
отчёт, история, кэш) новый детектор получает бесплатно через порт
`Detector`, но «полноценный поток наравне с `agw`/`pi`/`oss`» — это
изменения кода в перечисленных ниже местах, а не только новый адаптер.

### Маршрут A — детектор из конфигурации, без изменения кода

`code-scanner.config.json`, переданный через `--config` (доверенный
файл), секция `customDetectors`:

- `kind: "command"` — внешняя команда без shell: полный текст файла на
  stdin, на stdout JSONL-вердикты `{kind, excerpt, line?, confidence?}`.
  `excerpt` сверяется с исходным текстом; неподтверждённая находка
  отбрасывается с диагностикой.
- `kind: "http"` — `POST {path, text}` на `endpoint`; ответ
  `{entities: [{type, original, start?, end?}]}`; `kindMap` переводит
  `type` ответа в `FindingKind` (`"*"` — ключ по умолчанию).
- Общие поля: `id` (становится легальным значением `streams`/`--streams`), `concurrency`
  (1..128), `timeoutMs`, `headersEnv` — имя заголовка → имя
  env-переменной (значения секретов в конфиге не хранятся).

Включение — opt-in любым из двух способов: флагом `--streams <id>` или
ключом `streams` в доверенном конфиге (по умолчанию custom-потоки не
запускаются ни в одном). Preflight проверяет
доступность endpoint/команды и наличие переменных из `headersEnv`.
В дашборде такой поток виден под своим `id`.

Про egress и доверие: `code-scanner.config.json`, найденный в корне
сканируемого репозитория, — недоверенный ввод: его `customDetectors`,
`streams`, `out`, `cache.dir` и другие привилегированные ключи
игнорируются с предупреждением, применяются только `schemaVersion`,
`concurrency` и `cache.enabled`. Чужой репозиторий сам по себе не
подключит HTTP-детектор и не сменит набор потоков — для этого нужен явный
`--config`/`--streams` от оператора. Осторожнее с `--config`, указывающим
на файл внутри сканируемого репозитория: он считается доверенным,
просмотрите его перед запуском. Доверие к endpoint лежит на владельце
конфигурации.

Подходит, если инструмент говорит нужный формат или оборачивается тонким
скриптом. Ограничения: только существующие `FindingKind`; вызовы строго
по файлам (path-only псевдо-группы ему не передаются); команда теоретически
может обращаться в сеть — доверие к ней на владельце конфигурации.

Формат — [openspec/specs/detector-custom/spec.md](../openspec/specs/detector-custom/spec.md).

### Маршрут B — полноценный поток в `packages/detectors`

Адаптер `packages/detectors/src/<name>/` реализует порт `Detector`
(`packages/core/src/application/detector.port.ts`):
`scan({item, signal})` → `{status:"ok", findings}` | `"skipped"` |
`"error"`. Находки возвращаются как `RawFindingInput` — `{kind, excerpt
(сырой), span?, confidence, detectorVersion}`: id, severity, paths и
маскирование ставит конвейер (`normalizeAll` — единственная точка
маскирования, `fuseFindings` — слияние совпадений).

Бесплатно через порт: маскирование, fusion, вердикты и coverage, кэш,
`findings.json`/`sarif`/`db`, инкрементальная история и прогресс в
дашборде. Ключ кэша строится из `Detector.version`
(`cache.port.ts: cacheKey(sha256, detector.version, configHash)`;
вызывается из `detector-outcome.ts` и `scan-pack*.ts`) —
при изменении поведения детектора поднимайте `version`, иначе кэш вернёт
устаревшие находки. `detectorVersion` в `RawFindingInput` — атрибуция
находки для отчёта и fusion, а не часть ключа кэша.

Швы, которые всё равно требуют кода:

- `DETECTOR_IDS` (`packages/core/src/domain/baseline/finding-kind.ts`) — без
  записи id не станет легальным значением `--streams`.
- `buildDetectors` (`apps/cli/src/stream-activity/wire-detectors.ts`) — switch по id
  создаёт адаптер.
- `streamChecks` (`apps/cli/src/preflight/preflight.ts`) — проверки бинаря, ключей
  и endpoint для нового потока; сейчас там захардкожены `oss`/`pi`/`agw`.
- Лимит параллелизма — `streamLimit` в `scan-pipeline.ts`: без кейса
  поток получит `Detector.concurrency` либо запасной лимит `files`.
  Отдельная ручка — это `ScanConcurrency` (`scan-types.ts`), merge в
  `scan-config.ts` и флаг в `args.ts`.
- Каталог дашборда — `defaultStreamOptions` (`apps/cli/src/ui/cache-warning/dto.ts`):
  id подставится из `DETECTOR_IDS`, но подпись выбирается жёстким
  маппингом — новый поток сейчас получил бы чужой лейбл «pi agent».
  Автоматической адаптации UI нет: лейбл и возможные под-инструменты
  (как `gitleaks`/`fio` у `oss`) прописываются вручную.
- Текст помощи — `USAGE` в `apps/cli/src/args/args.ts` перечисляет потоки.
- `streamConfigHash` (`stream-config-hash.ts`) — если у потока есть влияющие на
  выдачу настройки, их надо добавить в `StreamHashInput`, иначе кэш
  переиграет устаревшие находки.
- OpenSpec — изменение поведения идёт через дельту в `openspec/changes/`
  и зелёный `pnpm spec:check`; egress нового потока документируем как у
  остальных (таблица в `docs/checks.md`, `SECURITY.md`).

Если нужен **новый вид находки**: `FindingKind` — закрытый union
(`FINDING_KINDS` в `finding-kind.ts`). Плюс `BASE_SEVERITY`
(`fusion.service.ts`), `KIND_ORDER`/`KIND_TITLES`/`KIND_STEPS`
(`packages/report/src/deterministic-json/remediation.ts`; заголовки SARIF берутся оттуда же)
и подписи в viewer/дашборде. Если существующих восьми видов хватает — переиспользуйте их.

Ориентир — поток `oss`: Gitleaks запускается один раз на наборе
tracked-файлов, `scansSkipped: true` даёт ему path-only псевдо-группы.
Внешние вызовы — только за адаптером: `spawn` массивом аргументов без
shell, env-allowlist, timeout.

### Что выбрать

- Быстрая проверка инструмента или редкий запуск — маршрут A: конфиг,
  без кода, opt-in.
- Постоянный поток со своим preflight, лейблом в UI, настройками и
  (возможно) новым видом находок — маршрут B по списку швов выше.
  Конвейер трогать не нужно; работа — адаптер плюс проводка в
  composition root и UI.
