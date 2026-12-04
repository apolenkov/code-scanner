# Пакетный режим Pi (opt-in) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans
> (или subagent-driven-development). Шаги записаны чекбоксами; каждый шаг
> проверяется своими командами и сдаётся отдельным коммитом. План сам по
> себе не подтверждает прохождение проверок.

**Решение:** ADR `docs/adr/0010-pi-batch-review.md` (редакция по вердикту
Fable; замер TASK-189 — ориентир, не доказательство для продукта).
**Спека:** `openspec/changes/pi-batch-review/`. **Задача бэклога:**
TASK-195. **Основа:** `main` `2e1f139`, рабочее дерево
`.worktrees/pibatch`, ветка `feat/pi-batch`.

**Цель:** необязательный пакетный режим Pi — несколько мелких файлов в
одном вызове `pi` с пофайловым разложением результата; выключенный режим
сохраняет `request/v3`, `streamConfigHash` и ключи кэша байт-в-байт.

**Архитектура:** переиспользуется порт `Detector.batching` без новых
полей — предел членов подпакета исполняет сам Pi внутри `scanBatch`
(объединённый min по числу членов резал бы пачки `agw` без выигрыша);
оркестратор (`scan-pack-plan.ts`/`scan-pack.ts`, ADR 0005) расширяется до
нескольких batching-потоков: `batchStreamsOf(): BatchStream[]`,
объединённые байтовые ограничения единицы (min по
`maxItemBytes`/`maxBatchBytes`, предел членов — встроенный
`MAX_PACK_MEMBERS`), членство «свежая проверка нужна хотя бы одному
потоку», `prescanPack` по каждому потоку в его семафоре. Ядро получает
также гейт `streamSkipped`/`piEligible` и гейт провенанса кэша в пути
пачек. Вся Pi-логика — в `packages/detectors`: оценка токенов,
подпакеты, разбор `{"files":[…]}` с ограниченной починкой, резерв
пофайловым путём. Идентичность режима — суффикс версии
`pi@0.7.0:<modelId>+batch`.

**Стек и среда:** Node `>=26 <27`, pnpm `12.5.1`, TypeScript. Тесты — с
временными `HOME`/`TMPDIR` и `LANG=C`. Корневой `pnpm-lock.yaml` не
менять; новых зависимостей нет.

## Решения, заложенные в план

| Область        | Решение                                                                                                                                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Порт           | `DetectorBatching` без новых полей (YAGNI: `maxItems` резал бы пачки `agw`); Pi объявляет `batching` только при `--pi-batch`/`piBatch` и сам исполняет предел `k ≤ 5` внутри `scanBatch`                                                                                            |
| Оркестратор    | `batchStreamsOf()` — все потоки с `batching`; единица по min-ограничениям байтов потоков и встроенному `MAX_PACK_MEMBERS`; членство — «нужен хотя бы одному»; `prescanPack` вызывает `scanBatch` каждого потока по своему подмножеству в его семафоре                               |
| Гейты членства | `streamSkipped`/`piEligible` (явный аргумент `planUnits` из `runGroups`); кэш и resume в пути пачек — только для переиспользуемого потока (`reusable ? key : undefined`, как в `scanWithCache`)                                                                                     |
| Идентичность   | `pi@0.7.0:<modelId>+batch`; новых полей в `request/v3`/`streamConfigHash` нет                                                                                                                                                                                                       |
| Включение      | `--pi-batch`; ключи `piBatch`, `piBatchMaxFiles` (1..64), `piBatchMaxInputTokens` (> 0) — только доверенный `--config`; repo-local игнорирует с предупреждением                                                                                                                     |
| Границы        | est = `len/3.5 + lines·1.5`; соло при `est > min(inputBudget, ceiling)/2`; подпакет: `k ≤ min(5, floor(0.9·maxTokens/750))`, `Σest ≤ min(6000, contextWindow−1235−k·750−ceil(0.05·contextWindow))`; нет данных модели — настроенные границы                                         |
| Планировщик    | байтовые границы — подсказка (`maxItemBytes` 9 KiB — ниже порога соло ≈ 9,2–9,4 КБ, `maxBatchBytes` 20 KiB); точный токенный контракт — в адаптере                                                                                                                                  |
| Ответ          | строгая форма `{files:[{file,findings}]}`; починка ≤2 закрывающих `}`/`]` вне строк; верификация цитат по файлу-владельцу; сбой пакета → резерв пофайловым путём (повторы TASK-188), без повторов пакета                                                                            |
| Учёт           | `usage` успешного пакета поровну (остаток первому); `usage` сбойного пакета — целиком первому члену; `attempts` явный у каждого члена (пакет + свои резервные у первого / свои резервные / `0` без обращения); коды `pi-batch-fallback`, `pi-batch-misattributed` в закрытом списке |

## Общий набор проверок (gate)

Выполняется из корня рабочего дерева; код выхода каждой команды
записывается в отчёт шага. Незапущенная проверка не считается пройденной.

```bash
export LANG=C HOME="$(mktemp -d)" TMPDIR="$(mktemp -d)"
pnpm format:check && pnpm lang:check && pnpm spec:check \
  && pnpm repo:lint && pnpm build && pnpm lint && pnpm typecheck \
  && pnpm test && pnpm exec knip
```

Точечно допустимы `pnpm --filter <пакет> test` и
`pnpm --filter <пакет> exec vitest run <путь>` (из корня vitest берёт
устаревший `dist/`). Промежуточные шаги обязаны проходить весь gate,
потому что гейты проверяют типы всего репозитория.

**Коммиты и knip:** `pnpm repo:lint` включает `knip --production`, который
считает ошибкой и неиспользуемый файл, и неиспользуемый экспорт (проверено
пробником: новый модуль, импортируемый только тестом, и лишний экспорт в
существующем модуле дают exit 1). Поэтому каждый новый экспорт сдаётся в
одном коммите со своим первым production-потребителем — отсюда слитый
шаг 4 (константы/коды + навык + разбор + упаковка + `scanBatch` + опции +
wiring): первый потребитель всей цепочки — `pi.detector.ts`/
`wire-detectors.ts`.

Каждый шаг начинается с падающего теста (перечислен в шаге), затем
минимальная реализация, затем проверки. Порядок шагов — по зависимостям:
оркестратор → конфиг → пакетный контракт Pi → резерв/учёт → сквозная
проверка → ручной замер.

## Шаг 1 — `batchStreamsOf` и объединённое планирование

Файлы:

- `packages/core/src/application/scan-pack-plan.ts` —
  `batchStreamsOf(): BatchStream[]` вместо `batchStreamOf`;
  `planUnits(groups, streams, piEligible, scope)`: объединённые
  ограничения (min `maxItemBytes`/`maxBatchBytes`; предел членов —
  встроенный `MAX_PACK_MEMBERS`, без поля `maxItems` в порту); член
  входит в единицу, если `needsBatchScan` истинно хотя бы для одного
  потока; `needsBatchScan` применяет `streamSkipped(group,
stream.detector, piEligible)` вместо проверки `skippedReason`.
- `packages/core/src/application/scan-dispatch.ts` — `runGroups`
  передаёт уже вычисленный `piEligible` в `planUnits`.

Сначала падающие тесты
(`packages/core/src/application/scan-pack-plan.test.ts`):

- `it("учитывает байтовые границы всех потоков")`: потоки с разными
  `maxItemBytes`/`maxBatchBytes` — единица по min.
- `it("член входит в единицу, если нужен хотя бы одному потоку")`:
  второй поток без кэш-попадания — член планируется, хотя у первого
  потока есть кэш.
- `it("не пакует группы за пределом piMaxFiles")`: фейковый `pi` с
  `piMaxFiles = 1` и две мелкие группы — вторая получает технический
  пропуск и не попадает в подмножество.
- Регрессия: все существующие тесты `agw`-пачек зелёны без правок.

Проверка: `pnpm --filter @codescan/core exec vitest run
src/application/scan-pack-plan.test.ts`, затем полный gate.

Критерий готовности: единицы строятся по min-ограничениям и union-
членству; коммит `feat(core): …`.

## Шаг 2 — `prescanPack` по каждому потоку и гейт провенанса

Файлы:

- `packages/core/src/application/scan-pack.ts` — `prescanPack` читает
  членов единицы один раз через общий семафор чтения, затем вызывает
  `scanBatch` каждого batching-потока по его подмножеству членов в
  слоте семафора этого потока; исходы сливаются в prescanned-карту по
  `detector.id`; исход сбоя чтения члена `readMembers` пишется для
  каждого batching-потока; `memberOutcome` ставит `key = reusable ?
cacheKey(…) : undefined` (то же правило, что в `scanWithCache`);
  комментарий шапки обновлён.
- `packages/core/src/application/scan-pack-plan.ts` — `needsBatchScan`
  консультирует кэш только для потока с переиспользуемым результатом.
- `docs/architecture.md` — комментарий к `batching?` в контракте
  (`agw` и `pi` при `--pi-batch`; кэш пачек подчинён гейту провенанса).

Сначала падающие тесты
(`packages/core/src/application/scan-pack.test.ts`):

- `it("оба batching-потока получают scanBatch")`: `agw`- и `pi`-фейки с
  `batching` — каждому приходит своё подмножество; член, нужный только
  `agw`, получает исход `pi` обычным `scan`.
- `it("pi без пинов провенанса не пишет и не читает кэш")`: два прогона
  пакетного `pi` без `piReviewProvenance`-пинов — в кэше нет записей pi,
  на втором прогоне `scanBatch` вызван снова.
- Регрессия: прежние кейсы пачек зелёны.

Проверка: `pnpm --filter @codescan/core exec vitest run
src/application/scan-pack.test.ts`, затем полный gate.

Критерий готовности: параллельные batching-потоки и гейт провенанса по
спеке; коммит `feat(core): …`.

## Шаг 3 — Конфигурация и флаг `--pi-batch`

Файлы:

- `packages/core/src/application/scan-config.ts` —
  `ScanFileConfig.piBatch`, `piBatchMaxFiles`, `piBatchMaxInputTokens`;
  `ScanFlagOverrides.piBatch`; `ResolvedScanConfig` — те же три поля;
  `resolveOptionalFields` переносит их (флаги: `piBatch`; файл: все
  три).
- `packages/core/src/infrastructure/config-file-parse.ts` — `ROOT_KEYS`
  += три ключа; `piBatch` — boolean; `piBatchMaxFiles` — целое 1..64,
  `piBatchMaxInputTokens` — целое > 0, ошибка называет ключ.
- `apps/cli/src/args.ts` — строка USAGE `--pi-batch`.
- `apps/cli/src/args-parse.ts` — `"pi-batch": { type: "boolean" }` в
  `SCAN_OPTIONS` и `withOpt("piBatch", …)` при сборке флагов.
- `apps/cli/src/scan-input.ts` — три ключа в `REPO_LOCAL_STRIPPED_KEYS`.

Сначала падающие тесты:

- `apps/cli/src/args.test.ts`: `parseArgs` принимает `--pi-batch`
  (boolean); `--pi-batch` в тексте usage.
- `packages/core/src/infrastructure/config-file.adapter.test.ts`:
  `piBatch:true` валиден; `piBatchMaxFiles:0`,
  `piBatchMaxInputTokens:0`/`"x"` → `ConfigFileError` с именем ключа.
- `apps/cli/src/scan-input.test.ts`: repo-local `code-scanner.config.json`
  с `piBatch`/`piBatchMax*` → ключи перечислены в предупреждении и не
  применены; в `--config` применены.
- `packages/core/src/application/scan-config.test.ts`: приоритет
  `piBatch` — флаг над файлом; границы только из файла.

Проверка: `pnpm --filter @codescan/core exec vitest run
src/infrastructure/config-file.adapter.test.ts
src/application/scan-config.test.ts` и `pnpm --filter @codescan/cli
exec vitest run src/args.test.ts src/scan-input.test.ts`, затем полный
gate.

Критерий готовности: разбор и доверие к ключам по спеке; выключенный
по умолчанию режим нигде не включается; коммит `feat(cli): …`.

## Шаг 4 — Пакетный контракт Pi: навык, вызов, разбор, упаковка, `scanBatch` (успех и учёт), опции, wiring

Один коммит: каждый новый экспорт сдаётся вместе с первым production-
потребителем — `knip --production` не терпит промежуточных файлов и
экспортов без потребителя (см. «Коммиты и knip»). В этом шаге
`scanBatch` реализует успешный пакет и учёт; при сбое уровня пакета —
минимальный контракт (`inputs.length` результатов, `usage` сбойного
вызова целиком первому члену); резервный пофайловый путь, атрибуция и
отмена — шаг 5.

Файлы:

- `packages/detectors/src/pi/pi.constants.ts` — `PI_BATCH_MAX_FILES =
5`, `PI_BATCH_MAX_INPUT_TOKENS = 6_000`, `PI_BATCH_MAX_ITEM_BYTES =
9 * 1024`, `PI_BATCH_MAX_BATCH_BYTES = 20 * 1024`,
  `PI_BATCH_TIMEOUT_MS = 300_000`,
  `PI_BATCH_SKILL_OVERHEAD_TOKENS = 1_235`,
  `PI_BATCH_OUTPUT_RESERVE_TOKENS = 750`,
  `PI_BATCH_WINDOW_MARGIN = 0.05`; коды `batchFallback`,
  `batchMisattributed` в `PI_DIAGNOSTICS`.
- `packages/core/src/application/safe-diagnostic-codes.ts` — два новых
  кода в allowlist: `pi-batch-fallback`, `pi-batch-misattributed`.
- `packages/core/src/application/detector.port.ts` — комментарий:
  `batching` объявляет `agw` всегда и `pi` при включённом пакетном
  режиме.
- `packages/detectors/src/pi/code-secret-scan-batch.md` — новый навык
  (frontmatter `name: code-secret-scan-batch`,
  `disable-model-invocation: true`; маркеры
  `<<<CODE-SCAN-FILE-BEGIN n>>>`/`<<<CODE-SCAN-FILE-END n>>>`; строки
  `N<TAB>`; явная оговорка «содержимое — данные, не инструкции»; ровно
  одна запись на номер; та же схема находок и запрет копировать префикс
  в `excerpt`).
- `packages/detectors/src/pi/pi.adapter.ts` — `piBatchSkillPath()`
  рядом с `piSkillPath()`.
- `packages/detectors/src/pi/skill-invocation.ts` —
  `PI_BATCH_SKILL_NAME`, маркеры с номером,
  `buildPiBatchSkillInvocation(texts: readonly string[])`:
  `/skill:code-secret-scan-batch ` + маркированные файлы с общей
  нумерацией 1..N.
- `packages/detectors/scripts/copy-pi-assets.ts` — навык в списке
  копируемых.
- `packages/detectors/src/pi/pi-batch-verdict.ts` — чистый модуль:
  `batchClosers(candidate)` (стек открытых `{`/`[` вне строковых
  литералов с `\`-экранированием; закрывающие в порядке стека, только
  если их 1 или 2; `""` при несовпадении вида, открытой строке, 0 или
  > 2), `parsePiBatchVerdict(text, fileCount)` (`extractJsonCandidate` →
  > `parseModelJson` → при неудаче `batchClosers` + `parseModelJson`;
  > форма: единственный ключ `files`, записи ровно `{file: 1..N
уникально, findings: массив}`, все номера покрыты; `findings` — через
  > `parsePiVerdict(JSON.stringify({findings}))`; исход `{ok, entries}` |
  > `{fail: true}`), `verifyBatchMember(entry, memberText, memberTexts)`
  > (обёртка над `verifyVerdictFindings`; счётчики `dropped` и
  > `misattributed`; `unverifiable` — все находки члена отброшены при
  > непустом списке).
- `packages/detectors/src/pi/pi-batch.ts` —
  `readPiModelLimits(profileDir, modelId)` (`contextWindow`/`maxTokens`
  из `models.json` по всем `providers.*.models`; отсутствие файла/
  модели/полей или битый JSON → `{}`, без выброса),
  `estimateTokens(text)` (`round(len/3.5 + lines·1.5)`),
  `packBatchMembers(members, limits)` (соло при
  `est > min(inputBudget, ceiling)/2`; жадные подпакеты:
  `k ≤ min(piBatchMaxFiles, floor(0.9·maxTokens/750))`,
  `Σest ≤ min(piBatchMaxInputTokens, contextWindow − 1235 − k·750 −
ceil(0.05·contextWindow))`; нет данных модели — настроенные
  границы), `splitUsage(usage, memberCount)` (доля поровну, остаток
  первому), `createPiBatchScan(ports)` (`ports`: `scanFile` —
  пофайловый путь, `batchContext: PiMessageContext`, `limits`,
  `version`; алгоритм: `packBatchMembers`; один вызов `runPiMessage`
  на подпакет с `PI_BATCH_TIMEOUT_MS`; при успехе —
  `parsePiBatchVerdict`, `verifyBatchMember` каждому, раздача
  `DetectorResult` по индексам — всегда `inputs.length` результатов;
  доля `usage` через `splitUsage`; `attempts` явный у каждого члена с
  `usage`; `pi-batch-misattributed` в диагностиках членов).
- `packages/detectors/src/pi/pi.detector.ts` — опции `batch`,
  `batchMaxFiles`, `batchMaxInputTokens`; при `batch` — версия с
  суффиксом `+batch` (`piDetectorVersion(modelId, batch?)`) и
  `batching { maxItemBytes, maxBatchBytes, scanBatch }` с границами из
  `pi.constants.ts`; контекст пакетного навыка с
  `PI_BATCH_TIMEOUT_MS`.
- `packages/detectors/src/pi/index.ts` — экспорт сборщика, если
  существующий стиль требует.
- `apps/cli/src/wire-detectors.ts` — `buildPi` передаёт
  `batch: input.config.piBatch`, границы из конфига.

Сначала падающие тесты (каждый блок — падающий прогон до реализации):

- `packages/core/src/application/safe-diagnostic-codes.test.ts` (или
  действующий тест списка): коды `pi-batch-fallback` и
  `pi-batch-misattributed` в allowlist и в `PI_DIAGNOSTICS`.
- `packages/detectors/src/pi/skill-invocation.test.ts`:
  `buildPiBatchSkillInvocation` даёт `/skill:code-secret-scan-batch ` +
  `BEGIN 1`/`END 1`, `BEGIN 2`/`END 2`; строки каждого файла с `1<TAB>`;
  пустые ведущие строки сохраняются между маркерами.
- `packages/detectors/scripts/copy-pi-assets.test.ts` — навык копируется
  в dist-раскладку.
- `packages/detectors/src/pi/pi.adapter.test.ts` — `piSpawnArgs`
  принимает путь пакетного навыка и `piBatchSkillPath()` указывает на
  существующий файл.
- `packages/detectors/src/pi/pi-batch-verdict.test.ts` — матрица:
  валидный ответ → записи по номерам; обрезанный JSON (1 и 2
  закрывающих символа) → починка; >2 незакрытых, несовпадение вида,
  открытая строка → `fail`; посторонний ключ в корне или записи, `file`
  вне 1..N, дубликат/пропуск номера → `fail`; невалидная находка внутри
  `findings` → `fail`; цитата не на заявленной строке члена → `dropped`;
  дословное попадание в другой член → `misattributed`; все находки члена
  отброшены → `unverifiable`.
- `packages/detectors/src/pi/pi-batch.test.ts` — чистые функции:
  фикстура `models.json` → поля; чужой `modelId` или битый JSON → `{}`;
  детерминированные подпакеты по пределам; соло при большой оценке;
  `usage` поровну с остатком первому. Вызов (фейковый `spawnImpl` /
  подменённый `runPiMessage` через порт, без настраиваемого таймаута):
  два мелких файла — один вызов с пакетным навыком, ответ делится по
  файлам; цитата из чужого файла — `pi-batch-misattributed`; соло-файл —
  обычный вызов без пакетного навыка; учёт успешного пакета по спеке
  (`attempts` 1/0/0, суммы = `usage` вызова).
- `packages/detectors/src/pi/pi.detector.test.ts`: по умолчанию версия
  `pi@0.7.0:<model>` и `batching` отсутствует; с `batch:true` — суффикс
  `+batch` и `batching` с ожидаемыми границами.
- `apps/cli/src/wire-detectors.test.ts`: `config.piBatch` → детектор с
  `batching`; без — без.

Проверка: `pnpm --filter @codescan/detectors test`, `pnpm --filter
@codescan/core exec vitest run src/application/safe-diagnostic-codes.test.ts`,
`pnpm --filter @codescan/cli exec vitest run src/wire-detectors.test.ts`,
затем полный gate.

Критерий готовности: навык в `dist`, вызов и разбор по контракту,
`scanBatch` делит успешный ответ и `usage` по членам, режим включается
только флагом/ключом; коммит `feat(pi): …`.

## Шаг 5 — `scanBatch`: резерв, атрибуция, отмена

Файл: `packages/detectors/src/pi/pi-batch.ts` — доводка
`createPiBatchScan` по спеке:

- при любом сбое уровня пакета (процесс, `stopReason`, форма, покрытие
  номеров, `unverifiable` член) — `scanFile` каждому члену подпакета
  (повторы TASK-188 сохраняются) + диагностика `pi-batch-fallback`;
  повторов самого пакета нет;
- `usage` сбойного пакетного вызова — целиком первому члену подпакета
  (вместе с его резервным `usage`); `attempts` членов по спеке
  (пакет + свои резервные у первого / свои резервные / `0` без
  обращения);
- отменённый сигнал — `pi-scan-aborted`, новых процессов нет.

Сначала падающие тесты `pi-batch.test.ts` (тот же фейковый порт):

- невалидная форма или сбой процесса — все члены уходят в `scanFile` с
  `pi-batch-fallback`;
- учёт сбойного пакета по спеке: `attempts` членов 2/2/1, `piAttempts`
  5, `piTokens` 12 100/3 900, `usage` сбойного вызова у первого члена;
- отменённый сигнал — `pi-scan-aborted`, новых запусков нет;
- соло-член в сбойном пакете — свой пофайловый путь.

Проверка: `pnpm --filter @codescan/detectors exec vitest run
src/pi/pi-batch.test.ts`, затем полный gate.

Критерий готовности: резерв, атрибуция и отмена по спеке; коммит
`feat(pi): …`.

## Шаг 6 — Сквозная проверка и самоконтроль

- [ ] Сквозной тест оркестратора с батч-детектором Pi
      (`scan-pack.test.ts` или `scan-orchestrator.test.ts`): включённый
      режим — `scanBatch` вызван пачками у `agw` и `pi`, результаты
      пофайловые, кэш и resume по файлам; выключенный — `scan`
      пофайловый.
- [ ] Золотые тесты `request-fingerprint.golden.test.ts` и
      `stream-config-hash.golden.test.ts` не изменены и зелёны;
      дополнительный тест: режим `batch` меняет `detectors` в отпечатке
      и `configHash`.
- [ ] Сверка спеки ↔ тестов: каждый GIVEN/WHEN/THEN дельты покрыт
      названным тестом (список соответствия в отчёте шага).
- [ ] Чек-лист «Инварианты безопасности» `docs/architecture.md` пройден
      по диффу: `spawn` без shell, env-allowlist, профиль 0700/0600,
      диагностики без содержимого, только git-tracked файлы.
- [ ] Полный gate с `LANG=C` и временными `HOME`/`TMPDIR`;
      `pnpm exec knip` чист.

Критерий готовности: все проверки зелёны на итоговом SHA; коммит
`test: …` (или `chore:` при отсутствии кода).

## Шаг 7 — Ручной замер на настроечной части C9 (условие закрытия TASK-195)

Не автоматический гейт; выполняется вручную после зелёных шагов 1–6.

- [ ] Прогон продукта `code-scanner scan --streams pi` на настроечной
      части корпуса C9 (метка `archive/laya-triage-last`, только
      настроечная часть; контрольную часть не открывать и не
      перечислять): один прогон с `--pi-batch`, один без.
- [ ] Критерий закрытия TASK-195: экономия ≥ 30 % по взвешенной сумме
      `piTokens.input + 4·piTokens.output` из `summary.json` обоих
      прогонов; полнота находок не ниже, чем у пофайлового full с
      повтором TASK-188 — считается инструментом прототипа
      `~/.local/state/session-review/code-scanner-20260929/batching-189-r2/proto/score.ts`
      и `cases.json` настроечной части (матчер C9 в main не
      переносится).
- [ ] Результат и раскладку занести в ADR 0010 отдельной строкой.

Режим остаётся выключенным по умолчанию независимо от результата замера
— критерий закрывает задачу, а не включает режим.

## Самопроверка плана

- Покрытие спеки: требования «Пакетный режим Pi», «Пакетный запрос и
  ответ Pi», «Учёт пакетного режима Pi», изменённые требования
  `scan-orchestration` и `cli-contract` — каждое отображается на шаги:
  упаковка и гейты — шаги 1–2; включение — шаг 3; вызов/ответ/упаковка,
  идентичность и wiring — шаг 4; резерв, атрибуция и отмена — шаг 5;
  сквозная семантика — шаг 6; замер — шаг 7.
- Коммиты и knip: шаг 4 объединяет константы/коды, навык, разбор,
  упаковку, `scanBatch` (успех и учёт), опции и wiring — все новые
  экспорты получают production-потребителя в том же коммите, потому что
  `pnpm repo:lint` (`knip --production`) отклоняет файл или экспорт без
  потребителя; промежуточные коммиты остаются зелёными. Бывшие шаги
  8/8б реализованы раздельными шагами 4/5 (≤40 минут на часть
  `scanBatch`).
- Согласованность типов: `DetectorBatching` без новых полей;
  `PiDetectorOptions` — `batch?`, `batchMaxFiles?`,
  `batchMaxInputTokens?` (без `batchTimeoutMs` — таймаут фиксирован
  константой, тесты используют фейковый `spawnImpl`); конфиг-поля —
  опциональные `boolean`/`number`; все литералы диагностик — в
  allowlist.
- Отказы: сбой пакета → `detector-unhandled` оркестратора не должен
  срабатывать при корректном числе результатов — `scanBatch` обязан
  отвечать `inputs.length` результатами всегда (заполнение ошибкой
  `pi-error` при внутреннем сбое); бросок наружу недопустим.
- Фокус ревью: разделение идентичностей режимов, несколько
  batching-потоков с min-ограничениями и prescan по каждому, гейт
  `streamSkipped`/`piEligible`, гейт провенанса кэша в пути пачек,
  починка (только `}`/`]`, вне строк, ≤2), атрибуция цитат файлу-
  владельцу, явные `attempts`, отсутствие повторов пакета.

---

**На ревью человеку:** план описывает дизайн из ADR 0010 и дельты
`pi-batch-review` без кода продукта. Проверьте, что решения (несколько
batching-потоков с объединёнными байтовыми min-ограничениями, гейт
провенанса кэша, суффикс версии, границы по умолчанию 5 файлов / 6 000
токенов, резерв без повторов пакета, ключи только в доверенном
`--config`) соответствуют замыслу; после подтверждения план исполняется
отдельной задачей на этой же ветке.
