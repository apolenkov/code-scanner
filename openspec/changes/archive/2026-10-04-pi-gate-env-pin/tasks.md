# Tasks

- [x] Падающие тесты: env-пин включает гейт для env-адреса и для явного
      флага; половина пары и изменяемый псевдоним — `unpinned` с
      предупреждением; расходящийся env-пин уступает конфигу с одним
      предупреждением; env-пин входит в разрешённую конфигурацию гейта
      (pi-gate-default.test.ts, scan-input.test.ts); repo-local конфиг
      не задаёт ни адрес, ни пин (scan-input.test.ts); настоящий путь ui —
      `resolveUiInput` + сборка детекторов с env-адресом и пином
      (ui-streams.test.ts)
- [x] `apps/cli`: env-пин `CODE_SCANNER_PI_GATE_REVISION` +
      `CODE_SCANNER_PI_GATE_ROUTE` в разрешении гейта; приоритет
      доверенного конфига; предупреждения; перенос пина в разрешённую
      конфигурацию гейта
- [x] Документация: `docs/pi-gate-service.md`, README, ONBOARDING,
      `.env.example`, `docs/architecture.md`, строка в «Последствиях»
      ADR 0014
- [x] Архивировать изменение (`openspec archive`), прогнать все гейты
