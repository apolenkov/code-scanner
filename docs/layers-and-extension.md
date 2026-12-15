# Слои, контракт детектора и расширение

Часть [архитектуры](architecture.md).

## Слои (onion, enforced ESLint boundaries)

| Слой                  | Содержит                                                                                            | Запрещено                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `core/domain`         | Finding, FileItem, SkipReason, kindFromAgwType, severityFor, sha256                                 | любые импорты вне domain/                                                                           |
| `core/application`    | порты (Detector, FileSource, Discovery, CacheStore), оркестрация, masking, fusion, scan-aggregation | node builtins (fs/http/crypto/worker_threads/os/process), `process`/`fetch` глобалы, sibling-пакеты |
| `core/infrastructure` | git-discovery, file-source, encoding, env-domains, config-file, custom-specs, cache-adapter         | —                                                                                                   |
| `packages/detectors`  | `agw/` `pi/` `oss/` — готовые проверки; `custom/` — дополнительное расширение                       | кросс-импорты между потоками                                                                        |
| `apps/cli`            | composition root: flags, config, preflight, проводка; папки `ui/`, `central/`, `pi/`                | импорт `ui/` из `central/` и `pi/`                                                                  |
| `packages/report`     | writer + templates                                                                                  | —                                                                                                   |
| `packages/history`    | SQLite-история (`history.db`) и переносимый `findings.db`, схема истории                            | —                                                                                                   |
| `apps/dashboard`      | React-дашборд истории и каталога находок                                                            | —                                                                                                   |
| `apps/viewer`         | React SPA, компилируется в однофайловый `index.html` отчёта                                         | —                                                                                                   |
| `packages/e2e`        | сквозные и живые (canary) тесты, замеры, офлайн-гейт `oss` и живой замер Pi на корпусе recall       | —                                                                                                   |

## Контракт детектора (порт)

```ts
interface Detector {
  id: DetectorId;
  version: string; // входит в cache key и detectorVersion
  piReviewProvenance?: PiReviewProvenance; // доверенная личность маршрута и модели Pi
  scansSkipped?: boolean; // видит path-only псевдо-группы
  dependsOnPaths?: boolean; // получает все пути одинаковых файлов; пути входят в cache key
  concurrency?: number; // свой лимит параллельности (custom-детекторы)
  batching?: DetectorBatching; // опционально: упаковка мелких групп (agw всегда; pi — по умолчанию, отключается --no-pi-batch)
  scan(input: DetectorInput): Promise<DetectorResult>;
}
```

Адаптер должен вернуть один из вариантов `DetectorResult`:

- `{status:"ok", findings: RawFindingInput[], diagnostics?, usage?}`
- `{status:"skipped", reason, diagnostics?}` — собственный лимит детектора
  (напр. `pi-file-too-large`) — считается в coverage как skipped
- `{status:"error", code, message?, findings?, usage?}` — типизированная ошибка.
  `findings` несут то, что найдено рядом со сбоем (второй движок `oss`): они
  маскируются и попадают в отчет, но файл не считается проверенным и в кэш не
  пишется. Вердикт такого файла `error`: прогон без находок завершается с кодом
  `3`, а пропуски код не меняют.

Если адаптер всё же бросит исключение, `guardedScan` превратит его в
`detector-unhandled`; остальные файлы продолжат проверяться.

`RawFindingInput` = `{kind, excerpt(немаскир.), span?, confidence,
detectorVersion}` — **без** id/detectors/severity/paths: их ставит
пайплайн. `normalizeAll` маскирует находки до записи в кэш и обычный
отчёт. Режим `--reveal` намеренно оставляет открытые выдержки в каталоге
отчёта; центральная история их не сохраняет.

## Как добавить проверку

Основной путь — подключить готовый анализатор к порту `Detector`. Так уже
работают AGW, `pi`, Gitleaks и локальные правила ФИО. Новый адаптер
размещается в `packages/detectors/src/<name>/`. Для **custom**-потока и для
`customDetectors` основной конвейер менять не нужно: он ограничивается
общим лимитом чтения `concurrency.files`, а в каталоге считается
пользовательским потоком.

Для нового **встроенного** потока одного адаптера недостаточно: `pi`
встроен в этапы конвейера ядра, а список потоков
закрыт. Чек-лист точек правки:

1. `packages/core/src/domain/baseline/finding-kind.ts` — `DETECTOR_IDS`;
2. `packages/core/src/application/scan-stream-control/scan-types.ts` — поле в `ScanConcurrency`
   и ветка в `streamLimit` (`scan-pipeline.ts`); без неё поток получит
   лимит `concurrency.files`;
3. `apps/cli/src/stream-activity/wire-detectors.ts` — сборка адаптера (`buildOne`),
   `apps/cli/src/scan-command/scan-input.ts` — ввод и `apps/cli/src/preflight/preflight.ts` —
   проверка потока; секция конфигурации потока, если она есть, — в
   `packages/core/src/infrastructure/config-file/config-file-parse.ts`;
4. `apps/cli/src/ui/cache-warning/dto.ts` — подпись в каталоге потоков
   (`defaultStreamOptions`); иначе поток подпишется как `pi agent`;
5. `apps/viewer/src/finding-details/finding-labels.ts` — `BUILTIN_STREAMS`; иначе поток
   отобразится как пользовательский;
6. ветки по `detector.id` в `packages/core/src/application/`
   (`detector-outcome`, `scan-progress`, `scan-stream-resume` и др.) —
   проверить `git grep '"pi"'`.

Если добавить только адаптер, поток не выберется и не будет показан в
отчёте.

Для особого инструмента есть **необязательное расширение**
`customDetectors`: команда получает текст файла через стандартный ввод,
HTTP-детектор получает `{path, text}` по указанному адресу. Эти проверки
включаются только явным выбором. Перед включением HTTP-детектора оператор
должен проверить адрес и разрешение передавать ему содержимое файлов.
Формат конфигурации описан в
`openspec/specs/detector-custom/spec.md`.
