# Tasks

- [x] ADR 0013 и дельта openspec; `pnpm spec:check`
- [x] `packages/core`: литерал `classifier-threshold` в `PI_PATH_REASONS`
      и `PI_SELECTION_REASONS`; тесты полноты перечислений
- [x] `packages/core`: порт `PiGate` (`score | error`, без исключений
      наружу), коды `pi-gate-error`/`pi-gate-invalid` в allowlist
      диагностики; тесты
- [x] `packages/core/application`: `piGate` в `ScanConfig` и `ScanDeps`;
      вызов гейта в `scan-two-phase` (чтение через `rereadGroup`, общий
      семафор чтений, `AbortSignal`, параллельность 4, порядок по
      каноническому пути); решение отбора и `classifier-threshold`;
      fail-open с диагностикой; тесты отбора, fail-open, остановки,
      детерминизма
- [x] `packages/core/application`: `piGate` в `streamConfigHash`
      (`null` при выключенном — золотые тесты без изменений); тесты
- [x] `apps/cli` и `packages/history`: `piGate` в отпечатке запроса и в
      `request_json` (безопасные поля), tolerant-декодирование; тесты
      совместимости
- [x] `packages/detectors`: адаптер `pi-gate` (System One, capped body,
      `redirect: "error"`, Bearer только из env, вопросы
      `laya-questions-2`); тесты контракта, таймаута, малформед-ответа и
      отсутствия утечек текста/токена в ошибки
- [x] `apps/cli`: флаги `--pi-gate-url`, `--pi-gate-threshold`,
      `--pi-gate-model`; секция `piGate` в доверенном `--config`
      (loopback или `https`, иначе код 2); предупреждение о границе
      данных; вырезание `piGate` из repo-local конфига; preflight;
      проводка в `ScanDeps`; тесты разбора, доверия и preflight
- [x] `apps/viewer` и `apps/dashboard`: подпись
      `classifier-threshold`, тесты
- [x] Документация: README, ONBOARDING, `docs/architecture.md`
- [x] Проверка на локальном Kev: демо-прогон с гейтом и без, сверка
      отсева и находок
- [x] Архив дельты и полный прогон `format:check`, `lint`, `typecheck`,
      `spec:check`, `repo:lint`, `build`, `test`
