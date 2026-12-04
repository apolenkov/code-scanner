# Tasks

## 1. Падающий тест

- [x] 1.1 В `apps/cli/src/pi-endpoint-resolve.test.ts` расширить тест
      `piPinGuard`: когда повторная проба возвращает `ok: false`, результат
      несёт исход `unconfirmed` и ту же фиксированную причину пробы
      (например, `two probes disagreed — the endpoint balances the load, pin
manually`); для `same`/`changed` исход прежний. Проверка:
      `pnpm --filter @codescan/cli exec vitest run src/pi-endpoint-resolve.test.ts`
      падает на новом ожидании.
- [x] 1.2 Там же расширить тест `settle`: при `unconfirmed` строка stderr
      содержит `did not confirm`, причину пробы и `not cached`; при
      `changed` — прежний текст `another deployment`; значений пинов в
      строках нет. Проверка: тот же `vitest run` падает на новом ожидании.

## 2. Реализация

- [x] 2.1 Тип исхода проверки: `PinCheck` становится `"same" | "changed" |
{ readonly unconfirmed: string }` (причина — фиксированная строка из
      `EndpointPin.reason`). Тип объявить в `apps/cli/src/scan-input.ts`
      (поле `piPinGuard`) и импортировать в `pi-endpoint-resolve.ts` как
      `import type`, чтобы не вводить цикл модулей. Проверка:
      `pnpm typecheck` зелёный.
- [x] 2.2 `same()` в `resolveEndpointPin` возвращает `{ unconfirmed:
again.reason }`, когда повторная проба не `ok`. Проверка: тест 1.1
      зелёный.
- [x] 2.3 `settleDeferredCache` печатает одну строку
      `pi pin: the endpoint did not confirm the deployment at the end of the
run (<причина>); this run's pi results were not cached`; строка для
      `changed` не меняется. Проверка: тест 1.2 зелёный, весь
      `pi-endpoint-resolve.test.ts` зелёный.

## 3. Проверки

- [x] 3.1 `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm build`, `pnpm test` —
      все с кодом 0.

## 4. Документы

- [x] 4.1 Убедиться, что README, ONBOARDING, `docs/architecture.md` и
      `docs/adr/0023-pin-from-endpoint.md` не цитируют старую формулировку
      (`grep -rn "did not confirm"` по `*.md` пуст) — правок не требуется;
      терминов не удалялось, `docs/removed-terms.txt` не меняется.
      Проверка: `pnpm lang:check` зелёный.

## Workflow follow-up

- Архивировать изменение после прохождения проверок (`/opsx:archive`),
  затем `pnpm spec:check`.
