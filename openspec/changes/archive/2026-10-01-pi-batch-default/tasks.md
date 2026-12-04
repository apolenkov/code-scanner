# Tasks

- [x] Утвердить решение владельца и ограничения замера (один корпус, одна
      модель, ревизия unknown, тариф не получен) в ADR 0011
- [x] `packages/core`: `ResolvedScanConfig.piBatch` — обязательный boolean;
      `resolveScanConfig` резолвит `флаг ?? доверенный конфиг ?? true`;
      тесты на умолчание и отказ через конфиг/флаг
- [x] `apps/cli`: флаг `--no-pi-batch`, конфликт с `--pi-batch` (код 2),
      обновление `USAGE`; тесты разбора и справки
- [x] `apps/cli`: `detectorInput` передаёт `piBatch` безусловно; тесты
      wiring — по умолчанию `+batch`/`batching`, при отказе прежняя
      идентичность без `batching`
- [x] `apps/cli`: подпись «единственное различие — `+batch` у `pi`» в
      `ui-resume-fingerprint`; отказ `resume-mismatch` с подсказкой
      `--no-pi-batch`; сужение `incompatibleResume`; тесты resume и
      add-stream через настоящий путь `ui-run-manager`
- [x] Тесты идентичности: золотые отпечатки отказного режима зелёные без
      изменений; repo-local `piBatch*` по-прежнему вырезаются
- [x] ADR `docs/adr/0011-pi-batch-default.md`, строка в
      `docs/adr/README.md`, пометка в ADR 0010
- [x] Документация: README, ONBOARDING, `docs/architecture.md`,
      `--help` — режим по умолчанию и отказ
- [x] Архивировать изменение (`openspec archive`), прогнать все гейты
