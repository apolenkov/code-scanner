# Tasks

- [x] Падающие тесты: уже прерванный сигнал не спавнит команду; abort между spawn и arming убивает запуск
- [x] Падающий тест: истёкший дедлайн не оставляет unhandled rejection (agw-transport.test.ts)
- [x] `runCustomCommand`/`wireRun`: проверка `signal.aborted` до spawn и после arming
- [x] `tryFetch`: `pending.catch(() => undefined)` до `abortable`
- [x] F-033 опровергнут пробой (`releaseLock` не бросает) — код не менялся, тест оставлен стражем
- [x] `pnpm --filter @codescan/detectors test` — 494 passed
- [x] `pnpm spec:check`
