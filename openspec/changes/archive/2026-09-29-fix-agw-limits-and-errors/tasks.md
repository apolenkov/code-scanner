# Tasks: fix-agw-limits-and-errors

Порядок — TDD: сначала падающий тест, затем реализация. Один логический
блок на коммит, сообщения в conventional-стиле (`refactor(detectors):`,
`fix(agw):`, `test(agw):`). Запросы в AGW и `pnpm demo` — только с явного
разрешения владельца.

## 1. Помощники границ суррогатных пар в `shared/` (design D4)

- [x] 1.1 Перенести `safeStart`, `safeEnd` и проверки половин пары из
      `packages/detectors/src/laya/laya-chunk.ts` в
      `packages/detectors/src/shared/utf16-boundary.ts` с unit-тестами:
      разрез между половинами пары, начало на младшей половине, края
      текста. `laya-chunk.ts` импортирует их из `shared/`, поведение не
      меняется. Проверка: `pnpm --filter @codescan/detectors test`, где
      `laya-chunk.test.ts` зелёный без правок, и `pnpm lint` (границы
      модулей).

## 2. Нарезка AGW (требование «Обработка больших файлов фрагментами», design D1–D3)

- [x] 2.1 Добавить в `agw-chunking.test.ts` тесты по сценариям спеки.
      Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/agw/agw-chunking.test.ts`
      падает на новых тестах.
  - строка из 25 000 символов: лимит, полное покрытие, перекрытие
    сегментов не меньше 1 000;
  - эмодзи на месте разреза и на начале перекрытия: каждый фрагмент
    `isWellFormed()`;
  - 30 коротких строк и строка из 9 500 символов: строка целиком,
    фрагментов два, ни один не лежит внутри предыдущего;
  - хвост длиной ровно в лимит помещается в последний фрагмент.
- [x] 2.2 Добавить тест-инвариант на порождённых текстах (короткие и
      длинные строки, CRLF, кириллица, эмодзи, крошечные строки).
      Проверяется: каждый фрагмент не длиннее лимита, покрытие без
      пропусков, строгий рост начала и конца, строка не длиннее лимита
      целиком лежит в одном фрагменте, суррогатные пары целы, сущность
      до 1 000 единиц на стыке целиком попадает в фрагмент. Проверка: тот
      же прогон vitest.
- [x] 2.3 Реализовать нарезку по design D3 в `agw-chunking.ts` на
      помощниках из `shared/`. Обновить комментарии модуля: длинная
      строка теперь делится, а не уходит целиком. У `AGW_DETECTOR_VERSION`
      оставить комментарий, почему версия не поднималась (ссылка на
      design D6). Проверка: `agw-chunking.test.ts` зелёный, прежние тесты
      нарезки прошли без правок.
- [x] 2.4 Добавить тесты детектора в `agw.detector.test.ts` на
      подменённом `fetch` с малыми `chunkChars`/`overlapChars`, по образцу
      теста CS-AUD-63. Проверка: `pnpm --filter @codescan/detectors test`.
  - ФИО пересекает разрез внутри длинной строки → после
    `normalizeFinding` и `fuseFindings` находка одна, на этой строке;
  - находка в третьем сегменте получает номер длинной строки;
  - находка после длинной строки получает свой номер.
- [x] 2.5 Добавить регрессию на демо-фикстуру в `agw-chunking.test.ts`:
      нарезка `examples/demo-repo/notes/long-mixed-notes.md` даёт
      фрагменты `[0, 9990)` и `[9952, 10353)`. Тест не в
      `tools/demo-fixture.test.ts`: корневой `vitest run tools/` не
      подключает условие `source` из `vitest.base.config.ts`, и
      `@codescan/detectors` там берётся из собранного `dist` (проверено
      зондом: устаревшая сборка отдала строку в 25 000 символов одним
      фрагментом). Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/agw/agw-chunking.test.ts`.
- [x] 2.6 Убедиться, что закладка стыка в e2e-корпусе не сдвинулась.
      Проверка: `pnpm --filter @codescan/e2e test` зелёный без правок
      `build-corpus.ts` и `scan.e2e.test.ts`.

## 3. Коды ошибок по HTTP-статусу (требование «Классификация ошибок AGW», design D5)

- [x] 3.1 Добавить в `agw.client.test.ts` тесты. Проверка: vitest падает
      на новых тестах.
  - 401 на отправке → `agw-auth`, ровно один запрос;
  - 403 на mapping → `agw-auth`;
  - 429 на каждую попытку → `agw-rate-limited` после исчерпания повторов;
  - 503 → `agw-server-error` (переписать тест «5xx exhausts retries →
    step http error»);
  - 400 с телом про длину → `agw-submit-rejected`, без повтора, у ответа
    `bodyUsed === false`;
  - 413 → `agw-submit-rejected`;
  - 404 на опросе → `agw-poll-http`;
  - дедлайн во время повторов → `agw-deadline`.
- [x] 3.2 Добавить коды `agw-auth`, `agw-rate-limited`, `agw-server-error`
      и `agw-submit-rejected` в `AGW_ERR` (`agw.errors.ts`). Добавить
      выбор кода по статусу в `agw-transport.ts`: тело ответа с ошибкой не
      читается, политика повторов прежняя. Проверка:
      `pnpm --filter @codescan/detectors test`.
- [x] 3.3 Добавить четыре новых кода в
      `packages/core/src/application/safe-diagnostic-codes.ts` и в
      `it.each` теста `scan-diagnostics.test.ts`: код сохраняется,
      сообщение с текстом сервера — нет. Проверка:
      `pnpm --filter @codescan/core test`.
- [x] 3.4 Добавить тест-сторож в `packages/e2e/src/`: для каждого кода из
      `AGW_ERROR_CODES` скан через `runScan` с детектором-заглушкой
      сохраняет код в результате файла, а не `detector-error`. Проверка:
      `pnpm --filter @codescan/e2e test`. Временное удаление любого
      AGW-кода из allowlist роняет тест.

## 4. Статусы верификации (требование «Асинхронное взаимодействие с AGW», design D7–D8)

- [x] 4.1 Добавить в `agw.client.test.ts` тесты. Проверка: vitest падает
      на новых тестах.
  - опрос `CREATED` → `PENDING_VERIFICATION` даёт
    `agw-verification-required`, после этого опроса запросов нет;
  - то же для `VERIFICATION_IN_PROGRESS`, `REJECTED` и
    `VERIFICATION_FAILED`;
  - неизвестный статус по-прежнему даёт `agw-poll-unknown-status`;
  - в `options` тела `POST /anonymize` нет `verificationMode`.
- [x] 4.2 Добавить `agw-verification-required` в `AGW_ERR`, распознавание
      статусов верификации в `classifyPoll` (`agw-protocol.ts`), код — в
      allowlist ядра и в `it.each` `scan-diagnostics.test.ts`. Проверка:
      `pnpm --filter @codescan/detectors test`,
      `pnpm --filter @codescan/core test` и
      `pnpm --filter @codescan/e2e test` (сторож из 3.4 видит новый код).

## 5. Интеграция

- [x] 5.1 Прогнать гейты CI: `pnpm format:check`, `pnpm lint`,
      `pnpm typecheck`, `pnpm test`, `pnpm coverage`,
      `OPENSPEC_TELEMETRY=0 pnpm spec:check`, `pnpm repo:lint`,
      `pnpm build`. Все должны быть зелёными.
- [x] 5.2 Приёмка — только с явного разрешения владельца: `pnpm demo`
      отправляет синтетические файлы демо в AGW и gateway. Ожидается: `agw`
      проверяет все файлы без ошибок, демо завершается с кодом 0. Длинные
      строки демо не проверяет (самая длинная строка фикстуры — 2 901
      символ), они покрыты группой 2.
