# Tasks

- [x] Корпус и замер этапа 1 (`tools/pi-gate-benchmark`,
      `docs/evidence/pi-gate-stage-1.md`) — отдельной веткой
- [x] `packages/core`: `piGate.modelRevision`/`routeFingerprint` в
      доверенном конфиге и в `streamConfigHash`; общий
      `isPinnedIdentity`; тесты
- [x] `apps/cli`: env-уровень `CODE_SCANNER_PI_GATE_URL`, двухшаговый
      зонд, таблица разрешения (opt-out/no-address/no-pi/invalid-url/
      unpinned/probe-failed/pin-mismatch/enabled), `--no-pi-gate`,
      `piGate:false`; уведомления; тесты
- [x] `packages/core`: предохранитель на три подряд ошибки
      (`pi-gate-disabled`), счётчик со сбросом успехом; тесты
- [x] `packages/core`: порт и файловый стор решений гейта
      (`<cacheDir>/pi-gate/`, свой конверт, промах на битом/чужом);
      оркестратор читает/пишет решения; тесты
- [x] `piGateStatus`/`piGateUsage` в `ScanOutcome`, `summary.json`,
      истории (терпимое декодирование), DTO дашборда, просмотрщике;
      тесты
- [x] `apps/cli`: `configHashWithoutGate` в отпечатке, подпись скачка
      умолчания, отказ `resume-mismatch` с `--no-pi-gate`, позитивный
      путь opt-out; тест через настоящий `ui-run-manager`
- [x] Документация: `docs/pi-gate-service.md`, README, ONBOARDING,
      `docs/architecture.md`, `--help`
- [x] ADR `docs/adr/0014-pi-gate-default.md`, строка в
      `docs/adr/README.md`, пометка «Заменено» в ADR 0013; критерий
      планки в харнесе замера и в сгенерированном свидетельстве
- [ ] Архивировать изменение (`openspec archive`), прогнать все гейты
