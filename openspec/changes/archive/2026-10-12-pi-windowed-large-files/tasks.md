# Tasks

Точечный запуск тестов: `pnpm --filter @codescan/detectors exec vitest run
<путь>` (аналогично `@codescan/core`, `@codescan/cli`, дашборд).

## 1. Разбиение на окна (чистая функция)

- [x] 1.1 Падающий тест `packages/detectors/src/pi/pi-windows.test.ts`:
      файл с оценкой ≤ цели даёт одно окно `startLine: 1` с исходным
      текстом; файл втрое больше цели даёт ≥ 3 окна, каждая строка ровно
      в одном окне, порядок сохранён, конкатенация окон равна файлу;
      ни одно окно не превышает цель по `estimateTokens`, кроме окна из
      одной строки длиннее цели; два вызова дают одинаковые границы.
      Проверка: `vitest run` падает (модуля нет).
- [x] 1.2 Реализовать `splitIntoWindows(text, targetTokens)` в
      `pi-windows.ts` на `estimateTokens` из `pi-batch-pack.ts`; константа
      `PI_WINDOW_TOKENS = 48_000` в `pi.constants.ts`. Проверка: тест 1.1
      зелёный, `pnpm --filter @codescan/detectors lint`.

## 2. Нумерация окна и навык

- [x] 2.1 Падающий тест в `skill-invocation.test.ts`:
      `buildPiSkillInvocation(text, hint, 2001)` даёт первую строку блока
      `2001<TAB>…`, подсказка доменов стоит до маркера; без третьего
      аргумента запрос байт-в-байт прежний (золотой тест не меняется).
      Проверка: `vitest run` падает.
- [x] 2.2 Добавить параметр `startLine` (по умолчанию 1) в
      `numberLines`/`buildPiSkillInvocation`. Проверка: тест 2.1 зелёный.
- [x] 2.3 В `code-secret-scan.md` добавить пункт: блок может быть окном
      большого файла, номера строк тогда начинаются не с 1 и являются
      номерами строк файла; остальные правила не меняются. Тест на текст
      навыка (рядом с существующими проверками плейсхолдеров в
      `pi.detector.test.ts` или `skill-invocation.test.ts`): навык
      содержит слово «window». Проверка: тест зелёный.

## 3. Код `pi-context-exceeded`

- [x] 3.1 Падающий тест `jsonl-parse.test.ts`: `message_end` с строковым
      `errorMessage` попадает в `PiAssistantMessage.errorMessage`;
      нестроковое или отсутствующее — `undefined`. Проверка: падает.
- [x] 3.2 Реализовать захват `errorMessage` в `jsonl-parse.ts`
      (необязательное поле, без копирования в другие структуры).
      Проверка: тест 3.1 зелёный, `jsonl-parse.property.test.ts` зелёный.
- [x] 3.3 Падающий тест в `pi.detector.test.ts`: `stopReason: "error"` с
      фикстурой текста `400: {"message":"litellm.ContextWindowExceededError:
… This model's maximum context length is 131072 tokens …"}` даёт один
      запуск и `error` `pi-context-exceeded` с токенами попытки; тот же
      `stopReason` с иным текстом — прежний `pi-stop-error` с тремя
      попытками; результат не содержит текста ошибки. Проверка: падает.
- [x] 3.4 Реализовать: константа кода в `pi.constants.ts`, сопоставление в
      `pi-message.ts` (`/ContextWindowExceededError|maximum context
length/i` только при `stopReason === "error"`), код в однократные в
      `pi-verdict-attempts.ts`, в allowlist
      `packages/core/src/application/safe-diagnostic-codes.ts` и его тест
      `scan-diagnostics.test.ts`. Проверка: тесты 3.3 и core зелёные.

## 4. Окна в `scanPiFile`

- [x] 4.1 Падающие тесты в `pi.detector.test.ts` (подменённый `spawn`):
      файл втрое больше окна с закладками в первом и последнем окне и на
      стыке окон → 3 запуска, stdin каждого несёт абсолютные номера,
      находки всех окон в результате с правильными `line`, диагностика
      `pi-windowed` с числом 3, `usage.attempts` 3; второе окно трижды
      невалидно → `error` `pi-verdict-invalid`, третий запуск отсутствует,
      `usage` — сумма выполненных; отмена `signal` после первого окна →
      `pi-scan-aborted`; файл ≤ окна → один запуск, диагностики нет.
      Проверка: падают.
- [x] 4.2 Реализовать в `pi.detector.ts`: `splitIntoWindows` →
      последовательный цикл `runPiVerdictAttempts` с
      `buildPiSkillInvocation(window.text, hint, window.startLine)` и
      `verdictResult(message, input.item.text, version)`; слияние
      находок/диагностик/`usage`; fail-closed; `pi-windowed` в allowlist
      безопасных кодов; `windowTokens` в `PiDetectorOptions`. Проверка:
      тесты 4.1 зелёные, `pi-batch.test.ts` зелёный без правок.
- [x] 4.3 Версия `pi@0.9.0` в `pi.constants.ts`; обновить ожидания версии
      в тестах детектора, батча и золотых тестах CLI (`request-fingerprint`,
      `wire-detectors`), не меняя иных ожиданий. Проверка:
      `pnpm --filter @codescan/detectors test` и `pnpm --filter @codescan/cli
test` зелёные.

## 5. Ключ `piWindowTokens`

- [x] 5.1 Падающие тесты: `packages/core/src/infrastructure/config-file-parse*.test.ts`
      — `piWindowTokens: 30000` принимается, `0` и `"x"` дают ошибку с
      именем ключа; `stream-config-hash.test.ts` — хеш меняется при
      заданном ключе и не меняется при его отсутствии;
      `apps/cli/src/request-fingerprint.test.ts` — то же для отпечатка;
      тест недоверенного конфига (`scan-input*.test.ts`) — ключ в
      репозиторном файле перечислен в предупреждении и не применён.
      Проверка: падают.
- [x] 5.2 Реализовать: `config-file-parse.ts` (`positiveIntField`, список
      доверенных ключей), `scan-config.ts`, `stream-config-hash.ts`,
      `apps/cli/src/scan-input-merge.ts`, `wire-detectors.ts`
      (`windowTokens` детектору), `request-fingerprint.ts`
      (`piLimitHashInput`, только при заданном значении). Проверка: тесты
      5.1 зелёные, `pnpm typecheck`.

## 6. Слова для кодов в UI

- [x] 6.1 Падающий тест `apps/dashboard/src/model/error-words.test.ts`:
      `pi-context-exceeded` описан как ошибка размера файла для модели,
      `pi-windowed` — как информационная заметка о проверке окнами.
      Проверка: падает.
- [x] 6.2 Добавить записи в `error-words-table.ts`; проверить, что
      просмотрщик (`apps/viewer`) показывает новые коды без падения
      (существующий тест на неизвестный код либо новый). Проверка: тесты
      дашборда и просмотрщика зелёные.

## 7. Синтетическая фикстура и живая приёмка

- [x] 7.1 В `packages/e2e/src/recall/recall-bank.fixture.ts` добавить
      рецепт с layout `windowed` (оценка ≈ 2,5 окна: закладка в первом и
      в последнем окне, одна на стыке) и ожидания в
      `recall-corpus.test.ts` (размер сверх `PI_WINDOW_TOKENS` по оценке,
      закладки на ожидаемых строках). Проверка:
      `pnpm --filter @codescan/e2e test` зелёный; `recall:live` не
      запускается в CI.
- [x] 7.2 Живая приёмка (вне CI, платно): `pnpm --filter @codescan/e2e
recall:live` на синтетическом корпусе — рецепт `windowed` даёт
      `checked`, `pi-windowed`, без `pi-context-exceeded`; итоговые числа в
      `docs/evidence/` только по синтетике. Проверка: отчёт recall зелёный
      по рецепту `windowed`.

## 8. Проверки и документы

- [x] 8.1 `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm build`, `pnpm test` — все
      с кодом 0.
- [x] 8.2 Документы: README (абзац о потоке `pi`: окна, `piWindowTokens`,
      коды `pi-context-exceeded`/`pi-windowed`, версия `pi@0.9.0`),
      ONBOARDING («Куда уходят данные»: большой файл уходит несколькими
      запросами тому же получателю), `docs/architecture.md` (ход `pi`),
      новый `docs/adr/0025-pi-windowed-large-files.md` (решения 1, 3, 4, 5
      с альтернативами) и ссылка в `docs/adr/README.md`; удалённых терминов
      нет, `docs/removed-terms.txt` не меняется. Проверка:
      `pnpm lang:check` и `pnpm spec:check` зелёные.

## Workflow follow-up

- Ручной прогон на проверочном наборе (`fixtures/demo-db`, `--no-cache`)
  выполнен 12.10.2026: `sample_flow.pkb` и `sample_utils.pkb` получили `checked` с
  `pi-windowed`, ошибок `pi` 0, `pi-context-exceeded` нет; результат остаётся
  локальным, в evidence не вносится.
- Архивировать изменение (`/opsx:archive`), затем `pnpm spec:check`.
