# Tasks

- [x] Дельта OpenSpec `2026-10-05-dashboard-finding-context` (этот каталог)
- [x] Падающие тесты `apps/cli/src/ui-context.test.ts`: путь вне
      манифеста и несуществующий путь → один и тот же 404; `..`,
      абсолютный путь, NUL → 422; симлинк-mode → 404; бинарный файл →
      422 `context-binary`; выход за 1 МиБ → 422 `context-too-large`;
      секретное расширение (`.pem`, `.env.local`) → 422
      `context-refused`; изменённый sha256 → 409 `context-mismatch`;
      `--no-auth` → 403 `auth-required` и `health.context === false`;
      нет заголовка мутации → 403 `forbidden`; `line`/`end`/`radius`
      вне границ → 422; bidi и управляющие символы заменены без сдвига
      длины; строка 401 code point обрезана с `truncated: true`; эмодзи
      на границе 400 не рвётся; второй параллельный запрос → 503
      `context-busy`; 31-й запрос за минуту → 429 `rate-limited`;
      реальный git-репозиторий во временном каталоге; содержимое строк
      отсутствует в ответах других эндпоинтов
- [x] `apps/cli/src/ui-api-status.ts`: коды `auth-required` (403),
      `forbidden` (403), `context-refused`/`context-too-large`/
      `context-binary` (422), `context-mismatch` (409),
      `context-unavailable`/`context-busy` (503), `rate-limited` (429)
- [x] `apps/cli/src/ui-dto.ts` + `ui-read.ts`: `manifest` в
      `UiReadStore`, типы ответа контекста
- [x] `apps/cli/src/ui-context.ts`: обработчик по порядку проверок
      контракта, чтение `git cat-file blob` без shell (кэп 1 МиБ,
      таймаут 10 с, `core.fsmonitor=false`, allowlist окружения),
      `decodeFile` как в скане, sha256-сверка с манифестом, окно строк,
      санитизация 1:1 по code point, семафор, rate limit 30/мин
- [x] `apps/cli/src/ui-routes.ts` + `ui-server.ts`: под-маршрут
      `context`, `contextEnabled` от наличия токена, `health` отдаёт
      `{ok: true, context: boolean}`
- [x] Обновлённый тест `health` в `ui-server.test.ts` (`context: true`
      в токен-режиме)
- [x] ADR 0018 + строка в `docs/adr/README.md`; `SECURITY.md` (раздел
      «Контекст строки в дашборде»); `docs/architecture.md` (инвариант
      `cat-file blob` и стрелка T13)
- [x] Гейты: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm lang:check`,
      `pnpm build`, `pnpm test`
