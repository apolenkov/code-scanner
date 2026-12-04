# Tasks: fix-oss-gitleaks-decoded-staging

Порядок — TDD: сначала падающий тест, затем реализация. Один логический
блок на коммит, сообщения в conventional-стиле (`test(oss):`, `fix(oss):`,
`chore(oss):`, `docs:`). Фикстуры в тестах — только синтетические; `pnpm
demo` и прогоны по рабочим репозиториям — с явного разрешения владельца.

## 1. Staging: декодированная копия (требование «gitleaks по git-tracked множеству», design D1, D3, D5)

- [x] 1.1 Добавить в `packages/detectors/src/oss/gitleaks-stage.adapter.test.ts`
      тесты на содержимое приватной копии (порог передаётся явно):
  - cp1251-исходник с грифом «Для служебного пользования» на третьей
    строке → копия равна `Buffer.from(text, "utf8")`, третья строка копии
    содержит гриф в UTF-8, число строк совпадает;
  - UTF-8-исходник без BOM с CRLF → копия байт в байт; с BOM → копия равна
    исходнику без первых трёх байт;
  - файл с нулевым байтом в первых 8 KiB в пределах порога → копия байт в
    байт;
  - cp1251-исходник с байтом `0x98` (недекодируемый) → копия байт в байт;
  - файл больше порога → копия байт в байт, размер совпадает.

  Проверка:
  `pnpm --filter @codescan/detectors exec vitest run src/oss/gitleaks-stage.adapter.test.ts`
  падает на новых тестах, существующие зелёные.

- [x] 1.2 Реализовать в `gitleaks-stage.adapter.ts`: параметр `maxFileBytes`
      у `stageTrackedGitleaksFiles`; в `stageOne` после `fstat` и сверки
      inode — если `size > maxFileBytes`, прежний потоковый путь; иначе
      чтение с того же дескриптора в буфер, `decodeFile` из
      `@codescan/core`, запись `Buffer.from(text, "utf8")` при успехе и
      исходного буфера при `binary`/`encoding`. Целевой файл по-прежнему
      `O_EXCL` и `0600`. Обновить шапку модуля. Проверка: прогон из 1.1
      зелёный; `pnpm lint` и `pnpm typecheck` без ошибок.

## 2. Порог через адаптер и детектор (design D2)

- [x] 2.1 Добавить в `gitleaks.adapter.test.ts` тест по сценарию «cp1251-файл
      с грифом»: tracked-файл в cp1251, подменённый `exec` читает копию из
      `scanRoot`, проверяет, что байты — UTF-8 с грифом на третьей строке,
      и пишет `report.json` с `corp-confidentiality-marker`, `StartLine: 3`
      → в `byFile` находка `confidentiality-marker` со `startLine: 3`.
      Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/oss/gitleaks.adapter.test.ts`
      падает.
- [x] 2.2 Пробросить порог: `GitleaksRunOptions.maxFileBytes?` и
      `OssDetectorOptions.maxFileBytes?`, по умолчанию
      `DEFAULT_MAX_FILE_BYTES` из `@codescan/core`; `runGitleaksLazy`
      передаёт его в `runGitleaksScan`, тот — в
      `stageTrackedGitleaksFiles`. Обновить jsdoc опций. Проверка: тест 2.1
      зелёный; `pnpm typecheck`.
- [x] 2.3 Добавить в `oss.detector.test.ts` тест: `maxFileBytes` меньше
      размера cp1251-файла → подменённый `exec` видит в копии исходные
      байты cp1251 (сырое копирование), а при пороге больше размера —
      UTF-8. Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/oss/oss.detector.test.ts`
      зелёный.

## 3. Wiring порога из конфига прогона (design D2)

- [x] 3.1 Добавить в `apps/cli/src/wire-detectors.test.ts` тест: `buildOss`
      передаёт `input.maxFileBytes` в `createOssDetector` (частичный
      `vi.mock("@codescan/detectors")` с шпионом на `createOssDetector`,
      остальные экспорты — оригинал). Проверка:
      `pnpm --filter @codescan/cli exec vitest run src/wire-detectors.test.ts`
      падает.
- [x] 3.2 Передать `maxFileBytes: input.maxFileBytes` в `buildOss`
      (`apps/cli/src/wire-detectors.ts`). Проверка: тест 3.1 зелёный;
      `pnpm lint`.

## 4. Версия детектора (design D4)

- [x] 4.1 Поднять `OSS_DETECTOR_VERSION` до `oss@0.2.0` в
      `packages/detectors/src/oss/oss.detector.ts`; обновить ожидания в
      `oss-tools.test.ts` (`toBe("oss@0.1.1")`) и
      `apps/cli/src/wire-detectors.test.ts`, а также комментарии с примером
      версии в `oss.detector.ts` и `gitleaks-binary.ts`. Проверка:
      `pnpm test` зелёный; `grep -rn "oss@0.1.1" apps packages` находит
      только тестовые данные `scan-orchestrator.test.ts`, не привязанные к
      константе.

## 5. Дедупликация между кодировками (требование «Одинаковые файлы проверяются один раз»)

- [x] 5.1 Добавить в `oss.detector.test.ts` тест по сценарию «дубликат в
      cp1251 и UTF-8»: два tracked-файла с одинаковым текстом и грифом в
      разных кодировках → подменённый `exec` видит в копии одинаковые
      байты для обоих путей, и `scan()` для любого из них возвращает
      находку `confidentiality-marker`. Проверка: прогон
      `oss.detector.test.ts` зелёный (тест проходит сразу после 1.2 и 2.2,
      он закрепляет следствие D1).

## 6. Документация

- [x] 6.1 Уточнить подпись связи с gitleaks в `docs/architecture.md`
      (строка «копия только tracked-файлов → JSON»): копия содержит
      декодированный текст, пропущенные файлы — исходные байты. Проверка:
      `pnpm lang:check` и `pnpm format:check` зелёные.

## 7. Приёмка

- [x] 7.1 Полный прогон ворот с фиксацией кодов выхода в этом файле:
      `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`,
      `pnpm repo:lint`, `pnpm build`, `pnpm test`.
      Прогон 2026-09-29 на `176b3d6`: `typecheck` 0, `spec:check` 0
      (15 passed), `repo:lint` 0, `build` 0, `test` 0 (core 481, detectors
      444, cli 373, e2e 43, history 123, report 55, dashboard 200, viewer
      63, tools 157). `format:check` и `lint` — код 1 только из-за
      gitignored артефактов плагина `.remember/`, которых нет в CI; те же
      проверки без них — код 0: `prettier --check . '!.remember/**'` и
      `eslint . --max-warnings 0 --ignore-pattern '.remember/**'`.
- [x] 7.2 Ручная приёмка с реальным gitleaks: `code-scanner scan
<синтетическая фикстура из пяти кодировок> --streams oss --no-cache
--no-fail` с изолированным `CODESCAN_HISTORY_PATH` → в
      `findings.json` у cp1251-файла есть `confidentiality-marker`, у
      UTF-8-файлов находки прежние, UTF-16-файл — `skipped(binary)`.
      Результат (число находок по файлам) записать сюда.
      Прогон 2026-09-29, gitleaks 8.30.1, один и тот же текст (гриф, ФИО,
      ключ, домен) в пяти кодировках: `a_cp1251.sql` — 4 находки, включая
      `confidentiality-marker@L2` (до фикса — 3, без грифа);
      `b_utf8.sql`, группа дубликатов с `a`, — 4 (до фикса — 3: гриф
      терялся через канонический cp1251-путь); `c_utf8_bom_crlf.sql` — 4,
      как раньше; `d_double_encoded.sql` — 2 (секрет и домен), как раньше;
      `e_utf16.sql` — `skipped(binary)`. Итого 10 находок против 9,
      номера строк не изменились.
- [x] 7.3 По согласованию с владельцем — замер времени `--streams oss` на
      репозитории с ~100 cp1251-файлами до и после изменения (риск
      «второе декодирование»); записать сюда обе длительности.
      Прогон 2026-09-29, `demo-db` (682 tracked-файла, 100 в cp1251), по
      два прогона `--streams oss --no-cache --no-fail` с изолированной
      историей, чередуя сборки: до (`origin/main` 9957506 в отдельном
      worktree) — 2154 мс и 2105 мс (wall 2,5 с и 2,4 с); после (код
      `176b3d6`) — 1897 мс и 1904 мс (wall 2,2 с и 2,2 с). Находки
      одинаковые: 535 в 682 файлах (грифов кириллицей в репозитории
      нет). Второе декодирование не замедлило прогон: запись копии из
      памяти дешевле потокового копирования fd → fd для файлов до 1 MiB.
- [x] 7.4 Архивировать изменение (`openspec archive`) и убедиться, что
      `pnpm spec:check` зелёный, а `openspec/specs/detector-oss-rules` и
      `scan-orchestration` содержат новые сценарии.
