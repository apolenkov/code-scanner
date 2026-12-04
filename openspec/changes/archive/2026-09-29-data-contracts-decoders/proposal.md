# Proposal: data-contracts-decoders

## Why

Аудит c08e9dc нашёл три расхождения на границе хранилища и UI:
`summary_json` разбирался в четырёх местах по разным правилам, а выгрузка
отчёта принимала `piProvenance` почти без проверки; `request_json`
проверялся только по `v === 1`, хотя потребители читают его поля
напрямую; события SSE дашборда приводились типом в обход guard. Кроме
того, HTTP-контракт дашборда объявлен вручную дважды без автоматической
сверки.

## What Changes

- Один декодер `decodeScanSummary` в `packages/history` и один разбор
  `parsePiReviewProvenance` в `@codescan/core`; чтение UI, выгрузка
  отчёта, выгрузка `findings.db` и слияние usage используют их.
- `request_json` проверяется по обязательным и необязательным полям;
  повреждённая запись даёт ошибку истории `history: scans.request_json
holds invalid <поле>`.
- События SSE `progress` и `done` проходят guard; при неверной форме
  вызывается `onError` (запасной опрос).
- Типовая сверка контракта дашборда и сервера (`contract-sync.test.ts`)
  падает в `pnpm typecheck` при расхождении.
- `StreamsProvider` сужен до `() => readonly StreamOption[]`.

## Impact

Спека `dashboard-history`; код `packages/history`, `packages/core`
(домен), `apps/cli/src/ui-*`, `apps/dashboard/src/{api,hooks}`,
`apps/viewer/src/report-data.ts`.
