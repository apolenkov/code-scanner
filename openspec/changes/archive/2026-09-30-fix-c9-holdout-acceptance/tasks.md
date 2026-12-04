## 1. Исправление приёмки

- [x] 1.1 Закрепить ложное принятие падающим синтетическим тестом; `pnpm exec vitest run tools/benchmark/c9-runner.test.ts` показывает `accepted` вместо `triage-rejected`
- [x] 1.2 Передать отдельный путь разметки и оценить замороженный порог после контрольной пары; `pnpm typecheck`
- [x] 1.3 Сохранить оценки и знаменатели в свидетельствах; `pnpm exec vitest run tools/benchmark/c9-evidence.test.ts`
- [x] 1.4 Проверить отказы, однократность и порядок чтения; `pnpm exec vitest run tools/benchmark/c9-runner.test.ts tools/benchmark/c9-runner-cli.test.ts`
- [x] 1.5 Выполнить `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm repo:lint`, `pnpm build`, `pnpm test`, `pnpm coverage`, `pnpm exec knip`, архивировать дельту и выполнить `pnpm spec:check`
