# Tasks: pi-batch-review

План с командами проверки —
`docs/superpowers/plans/2026-10-01-pi-batch-review.md`. Реализация
выполнена (TASK-195); единственный открытый пункт — ручной замер 5.4,
условие закрытия задачи, не гейтов.

## 1. Порт и оркестратор (core)

- [x] 1.1 `batchStreamsOf()` возвращает `BatchStream[]` — все потоки
      `enabled` с `batching` в порядке списка (порт без `maxItems`:
      предел членов подпакета исполняет сам детектор внутри `scanBatch`).
- [x] 1.2 `planUnits(groups, streams, piEligible, scope)`: объединённые
      байтовые ограничения единицы (min `maxItemBytes`/`maxBatchBytes`),
      предел членов — встроенный `MAX_PACK_MEMBERS`; членство «свежая
      проверка нужна хотя бы одному потоку», гейт `streamSkipped` по
      каждому потоку; тесты `agw` зелёны без изменений; тест «agw и pi
      оба получают `scanBatch`».
- [x] 1.3 `prescanPack`: члены читаются один раз через общий семафор
      чтения (исход сбоя чтения пишется для каждого batching-потока),
      `scanBatch` каждого потока — по своему подмножеству в его семафоре,
      исходы сливаются по `detector.id`.
- [x] 1.4 Гейт провенанса в пути пачек: `memberOutcome` ставит
      `key = reusable ? key : undefined`; `needsBatchScan` консультирует
      кэш только для переиспользуемого потока; тест — `pi` без пинов не
      пишет и не читает кэш, второй прогон снова пакетируется.
- [x] 1.5 `runGroups` передаёт `piEligible` в `planUnits`; тест — группа
      за пределом `piMaxFiles` не попадает в пачку.
- [x] 1.6 Комментарии `detector.port.ts`, `scan-pack.ts`,
      `docs/architecture.md`: `batching` объявляет и `pi` при включённом
      режиме.

## 2. Конфигурация и CLI

- [x] 2.1 `--pi-batch` (boolean) в `args.ts`/`args-parse.ts`; USAGE.
- [x] 2.2 `piBatch`, `piBatchMaxFiles` (1..64), `piBatchMaxInputTokens`
      (> 0) в `ScanFileConfig`/`ScanFlagOverrides`/
      `ResolvedScanConfig` и валидации `config-file-parse.ts`.
- [x] 2.3 Все три ключа в `REPO_LOCAL_STRIPPED_KEYS`; предупреждение из
      repo-local файла.
- [x] 2.4 `wire-detectors.ts` передаёт опции в `createPiDetector`.

## 3. Навык и разбор ответа (detectors)

- [x] 3.1 `code-secret-scan-batch.md` + `piBatchSkillPath` +
      `copy-pi-assets.ts` копирует навык в dist; тест копирования.
- [x] 3.2 `buildPiBatchSkillInvocation` в `skill-invocation.ts`:
      маркеры `<<<CODE-SCAN-FILE-BEGIN n>>>`/`…-END n>`, строки `N<TAB>`.
- [x] 3.3 `pi-batch-verdict.ts`: извлечение, починка ≤2 закрывающих,
      форма `{files:[{file,findings}]}`, покрытие номеров, верификация
      цитат по файлу-владельцу; тесты всех веток.

## 4. Детектор

- [x] 4.1 `pi-batch-pack.ts`: чтение `contextWindow`/`maxTokens` из
      `models.json` (`readPiModelLimits`, отсутствие → настроенные границы),
      `est`, соло, жадные подпакеты, один вызов на подпакет
      (`runPiMessage`, таймаут 300 с), раздача результатов и долей
      `usage`, явные `attempts` (пакет у первого члена / свои резервные /
      `0` без обращения), резерв через `scanPiFile`.
- [x] 4.2 `pi.detector.ts`: опции `batch`/`batchMaxFiles`/
      `batchMaxInputTokens`, версия `…+batch`, объявление `batching`
      только при включении.
- [x] 4.3 `PI_DIAGNOSTICS` и allowlist `safe-diagnostic-codes.ts`:
      `pi-batch-fallback`, `pi-batch-misattributed`.

## 5. Проверки

- [x] 5.1 Тесты: планировщик (несколько потоков, объединённые байтовые
      min-границы, eligibility, детерминизм), prescan и гейт провенанса,
      разбор/починка/атрибуция, резерв и учёт, флаг/конфиг/стрип, версия
      и `batching`.
- [x] 5.2 Золотые тесты отпечатка и хэша неизменны и зелёны.
- [x] 5.3 Полный набор гейтов; `openspec archive pi-batch-review --yes`
      после реализации.
- [ ] 5.4 Ручной замер (вне автоматических гейтов, условие закрытия
      TASK-195): прогон продукта `--streams pi` с `--pi-batch` и без на
      настроечной части корпуса C9 (`archive/laya-triage-last`;
      контрольную часть не открывать и не перечислять); критерий —
      полнота не ниже full с повтором и экономия ≥ 30 % при `w = 4`;
      режим по умолчанию остаётся выключенным независимо от результата.
