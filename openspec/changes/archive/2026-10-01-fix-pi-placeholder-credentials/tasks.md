# Tasks

## 1. Правило о переменных подстановки в навыке

- [x] 1.1 Добавить в `packages/detectors/src/pi/pi.adapter.test.ts` (блок
      `piSkillPath`) падающий тест: текст упакованного навыка перечисляет
      `&name`, `&&name`, `${NAME}`, `$NAME`, `%NAME%`, `{{ name }}`, `~NAME`,
      ссылки на окружение или хранилище как заглушки и содержит оговорку «a
      literal value in their place is still a secret». Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/pi/pi.adapter.test.ts`
      падает на новом тесте.
- [x] 1.2 Вставить в `packages/detectors/src/pi/code-secret-scan.md` сразу
      после пункта о `kind` правило из `design.md` (D2, вариант v4) без
      других правок навыка. Проверка: та же команда vitest проходит.
- [x] 1.3 Собрать пакет и убедиться, что навык попал в `dist`. Проверка:
      `pnpm --filter @codescan/detectors build` завершается с кодом 0, а
      `diff packages/detectors/src/pi/code-secret-scan.md packages/detectors/dist/packages/detectors/src/pi/code-secret-scan.md`
      ничего не выводит.

## 2. Версия детектора `pi@0.7.0`

- [x] 2.1 В `packages/detectors/src/pi/pi.detector.test.ts` поменять
      ожидание теста «version includes modelId for the cache key» на
      `pi@0.7.0:m1`. Проверка:
      `pnpm --filter @codescan/detectors exec vitest run src/pi/pi.detector.test.ts`
      падает на этом тесте.
- [x] 2.2 Поменять `piDetectorVersion` в
      `packages/detectors/src/pi/pi.constants.ts` на `pi@0.7.0`. Проверка:
      та же команда vitest проходит; `git grep -n "pi@0\.6\.0" -- packages apps tools`
      ничего не находит.

## 3. Итоговые проверки

- [x] 3.1 Прогнать гейты репозитория и записать коды выхода:
      `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`,
      `pnpm repo:lint`, `pnpm build`, `pnpm test` — все завершаются с кодом 0.
- [x] 3.2 Приёмка на реальных данных (нужны шлюз и AGW): повторный скан
      `demo-db/sample_schema` с `--streams agw,pi,oss`. Проверка: находки Pi несут
      `detectorVersion` `pi@0.7.0`, на строках `# dbdrv:` нет
      `credential-secret`, а находки `#Source Database …` и `OWNER = …`
      сохраняются.
