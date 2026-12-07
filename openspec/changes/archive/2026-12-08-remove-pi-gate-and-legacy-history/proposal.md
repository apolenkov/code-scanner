## Why

Версия 0.1.0 выходит впервые: у нее нет прежних установок и прежних баз истории. В репозитории при этом лежат две вещи, которые ей не нужны:

- гейт-классификатор перед потоком `pi` (`pi-gate`, модель Kev): он требует отдельного сервиса, которого читатель репозитория получить не может, и стенд замеров к нему;
- лестница миграций истории V1–V12 и сброс базы v6: они обслуживают базы, которых у пользователей 0.1.0 быть не может.

## What Changes

- **BREAKING**: гейт-классификатор удаляется целиком: флаги `--pi-gate-url`, `--pi-gate-threshold`, `--pi-gate-model`, `--no-pi-gate`, переменная окружения адреса, секция `piGate` конфигурации, кэш решений, блок `piGate` в сводке, истории, API и интерфейсах, стенд `tools/pi-gate-benchmark` и скрипт `gate:benchmark`.
- Секция `piGate` в файле конфигурации отклоняется как неизвестный ключ (exit 2). Удаленные флаги отклоняются как неизвестные аргументы. Переменная окружения адреса гейта не читается.
- **BREAKING**: история открывает только базы схемы v12 и создает новые одним набором DDL. Любая другая версия отклоняется ошибкой без изменения файла. Сброс стандартной базы v6 удаляется.
- Переносимый `findings.db` получает `request_json` только из известных полей снимка запроса.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `pi-classifier-gate`: все требования удаляются.
- `benchmark-corpus`, `benchmark-evidence`, `benchmark-throughput`: все требования удаляются вместе со стендом.
- `cli-contract`, `scan-orchestration`, `catalog-report`, `dashboard-history`, `finding-model`, `recall-corpus`: требования без гейта; в `dashboard-history` история только схемы v12.

## Impact

Удаляются целиком 61 файл (около 10 000 строк, из них стенд замеров и спеки гейта). Правки без удаления файла: `apps/cli`, `apps/dashboard`, `apps/viewer`, `packages/core`, `packages/detectors`, `packages/history`, `packages/report`, `packages/e2e`, документы. Оценка `git diff --shortstat`: 180–220 файлов, 14 000–17 000 удаленных строк.

Список путей, удаляемых целиком:

- `apps/cli/src/args-gate.ts`
- `apps/cli/src/pi/gate-default.test.ts`
- `apps/cli/src/pi/gate-default.ts`
- `apps/cli/src/pi/gate-probe.test.ts`
- `apps/cli/src/pi/gate-probe.ts`
- `apps/cli/src/preflight-gate.ts`
- `docs/evidence/kev-gate-direct-llm.md`
- `docs/evidence/pi-gate-stage-1.md`
- `docs/pi-gate-service.md`
- `openspec/specs/pi-classifier-gate/spec.md`
- `packages/core/src/application/pi-gate.port.ts`
- `packages/core/src/application/scan-pi-gate.ts`
- `packages/core/src/domain/gate-url.test.ts`
- `packages/core/src/domain/gate-url.ts`
- `packages/core/src/infrastructure/config-file-parse-pigate.ts`
- `packages/core/src/infrastructure/pi-gate-cache.adapter.ts`
- `packages/detectors/src/pi-gate/index.ts`
- `packages/detectors/src/pi-gate/pi-gate.adapter.test.ts`
- `packages/detectors/src/pi-gate/pi-gate.adapter.ts`
- `packages/detectors/src/pi-gate/pi-gate.questions.ts`
- `packages/history/src/gateway-history-schema.ts`
- `packages/history/src/history-reset-v6.ts`
- `packages/history/src/legacy-v8.fixture.ts`
- `packages/history/src/legacy-v8.test.ts`
- `tools/pi-gate-benchmark/bank.ts`
- `tools/pi-gate-benchmark/corpus-plan.ts`
- `tools/pi-gate-benchmark/direct-llm-bench.test.ts`
- `tools/pi-gate-benchmark/direct-llm-bench.ts`
- `tools/pi-gate-benchmark/direct-llm-summary-template.md`
- `tools/pi-gate-benchmark/direct-llm-summary.test.ts`
- `tools/pi-gate-benchmark/direct-llm-summary.ts`
- `tools/pi-gate-benchmark/direct-llm.test.ts`
- `tools/pi-gate-benchmark/direct-llm.ts`
- `tools/pi-gate-benchmark/evidence-template.md`
- `tools/pi-gate-benchmark/evidence.test.ts`
- `tools/pi-gate-benchmark/evidence.ts`
- `tools/pi-gate-benchmark/fetch-oss.test.ts`
- `tools/pi-gate-benchmark/fetch-oss.ts`
- `tools/pi-gate-benchmark/gate-score.test.ts`
- `tools/pi-gate-benchmark/gate-score.ts`
- `tools/pi-gate-benchmark/generate.test.ts`
- `tools/pi-gate-benchmark/generate.ts`
- `tools/pi-gate-benchmark/iteration-record.test.ts`
- `tools/pi-gate-benchmark/iteration-record.ts`
- `tools/pi-gate-benchmark/measure-options.test.ts`
- `tools/pi-gate-benchmark/measure-options.ts`
- `tools/pi-gate-benchmark/measure.test.ts`
- `tools/pi-gate-benchmark/measure.ts`
- `tools/pi-gate-benchmark/metrics.test.ts`
- `tools/pi-gate-benchmark/metrics.ts`
- `tools/pi-gate-benchmark/pi-batch-call.test.ts`
- `tools/pi-gate-benchmark/pi-batch-call.ts`
- `tools/pi-gate-benchmark/prepare-corpus.test.ts`
- `tools/pi-gate-benchmark/prepare-corpus.ts`
- `tools/pi-gate-benchmark/product-scan.test.ts`
- `tools/pi-gate-benchmark/product-scan.ts`
- `tools/pi-gate-benchmark/render.ts`
- `tools/pi-gate-benchmark/scan-spawn.test.ts`
- `tools/pi-gate-benchmark/scan-spawn.ts`
- `tools/pi-gate-benchmark/throughput.test.ts`
- `tools/pi-gate-benchmark/throughput.ts`

Из них `gateway-history-schema.ts` относится к лестнице миграций (V12 и CHECK причин `pi`): нужные для новой базы определения переносятся в один DDL.

## Non-goals

- Управление потоками в дашборде (Retry, Skip, Finish skipped, ADR 0017, файлы `gate-*` в `apps/cli/src/ui` и `apps/dashboard`): в коде оно называется "gate", но к классификатору не относится.
- Поток `pi`, двухфазный обход, `piMaxFiles`, переиспользование результатов `pi` по пинам (`pi-result-reuse.ts`).
- Чтение сохраненных значений прежних версий внутри схемы v12 (`laya`, `triage`, `not-selected`, `pi-not-selected`, `agw-oss-finding`) и отказ от удаленных ключей конфигурации ADR 0009. Формат отчета не меняется.
- Свой SHA-256 (ADR 0027): остается в силе, вычисление не меняется. В удаляемом коде был один из потребителей `sha256Hex` (ключ решения гейта), не единственный.
