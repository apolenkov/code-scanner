# Tasks: remove-laya-triage

План с командами проверки — `docs/superpowers/plans/2026-10-01-remove-laya-triage.md`.

> Сверка с кодом на main 52c5b6b2 (2026-10-11, TASK-482): отмечены только пункты, подтверждённые
> по репозиторию; доказательство — после тире. Неподтверждённое не отмечено, причина указана рядом.

## 0. Защита совместимости (на текущем main, поведение не меняется)

- [x] 0.1 Фикстура истории v8 со всеми прежними значениями, снятая текущим писателем и сохранённая как SQL-операторы (не `.db`) — `packages/history/src/legacy-v8.fixture.ts` (`LEGACY_V8_STATEMENTS`), тест `legacy-v8.test.ts`; файлов `*.db` в индексе Git нет
- [x] 0.2 Золотые значения хэша конфигурации и отпечатка запроса для `full`; чтение старого `summary_json`, кэша, `findings.json` v2 с Laya — `stream-config-hash.golden.test.ts`, `request-fingerprint.golden.test.ts:89`; `summary_json`: `legacy-v8.test.ts:144`; кэш: `cache.adapter.test.ts:158,240`; отчёт v2: `apps/viewer/src/app.test.tsx:82`

## 1. Удаление режима triage (поток laya пока на месте)

- [x] 1.1 Pi: запрос, схема, отзывы, навык triage; оркестрация отбора и `scan-triage*` — `git ls-files` не содержит файлов `*triage*` и `*laya*` вне `docs/` и `openspec/`; в коде остались только чтение старого и отказ от удалённых ключей (см. 7.2)
- [x] 1.2 CLI и конфигурация: удалённые флаги и ключи с явной ошибкой; дашборд `ui-pi-settings` — флаги `args-parse.ts:79-83` (тест `args.test.ts:283`), ключи `scan-input-merge.ts:32` (тесты `scan-input.test.ts:217`, `ui-api.test.ts:271`); файла `ui-pi-settings` нет
- [x] 1.3 Константы `piMode: "full"` в отпечатках, сводке и отчёте — `request-fingerprint.ts:164`, `scan-aggregation.ts:262`, `run-report-pi.ts:21`; вариант `triage` в `scan-types.ts:326` нужен только для чтения старых сводок

## 2. Удаление потока laya

- [x] 2.1 Детектор, ядро (`laya-assessment*`, настройки), порт и типы потока — файлов `*laya*` в `apps`, `packages`, `tools` нет (`git ls-files | grep -i laya`)
- [x] 2.2 CLI: `laya-config`, `ui-laya`, preflight, подключение детекторов; `--streams laya` с явной ошибкой — `scan-input-merge.ts:177`, `ui-api.ts:193`, `ui-resume-fingerprint.ts:40`; тест `ui-api.test.ts:278` («stream "laya" was removed (ADR 0009)»)
- [x] 2.3 Домен: `DETECTOR_IDS`, виды находок как устаревшие только для чтения — `finding-kind.ts:22` (`["agw", "pi", "oss"]`), `finding-kind.ts:27` (`REMOVED_STREAM_ID`), комментарий об устаревшем виде `finding-kind.ts:6`

## 3. История, отчёт, сводка

- [x] 3.1 Запись только действующих значений; чтение устаревших; `laya_assessments` не трогать — `open-history.test.ts:565` (запись без Laya), `history-reset.test.ts:158` (таблица сохранена), `legacy-v8.test.ts:132`
- [x] 3.2 `layaAssessments`, `layaCallMs`, порог не пишутся; декодер сводки принимает старое — `report-writer.test.ts:455,485,511`, `sarif.test.ts:224`, `summary-decode.ts:58`

## 4. Просмотрщик и дашборд

- [x] 4.1 Убрать оценки Laya, подсказки закрепления, режим и порог; старые данные показываются — в `apps/viewer` и `apps/dashboard` вывода оценок Laya нет; оставшийся `pin-hint.tsx` относится к закреплению модели Pi, а порог показывается только для старого `mode === "triage"` (`catalog-summary.tsx:123`)

## 5. Инструменты и строковые ссылки на пути

- [x] 5.1 Удалить `tools/benchmark`, `tools/triage-benchmark`, демо Laya и `demo:triage` — каталогов нет; в `package.json` остались `demo`, `demo:local`, `gate:benchmark` (Pi-гейт), `demo:triage` отсутствует
- [x] 5.2 `knip.json`, `vitest.base.config.ts`, `eslint-config/*`, `tools/lang-check.mjs`, `.gitleaksignore`, скрипты `package.json` — `git grep -i 'laya\|triage'` по этим файлам (кроме `.gitleaksignore`) пуст; в `.gitleaksignore` остались только коммит-привязанные отпечатки старых тестов (допустимый остаток)

## 6. Документация

- [x] 6.1 README, ONBOARDING, `docs/architecture.md`, AGENTS, CONTRIBUTING, `.env.example`, `openspec/config.yaml`, `.devin`, шаблон задачи — README, AGENTS, CONTRIBUTING, `.env.example`, `.gitlab/*` без совпадений; ONBOARDING:369, `docs/architecture.md:610-647` и `openspec/config.yaml:44` содержат только строку про удалённое со ссылкой на ADR 0009; каталога `.devin` в репозитории нет
- [x] 6.2 Баннеры исторических документов — `docs/superpowers/plans/2026-09-24-laya-stream.md` (баннер «архивный план», ADR 0009); `docs/evidence/live-canary.md:37` помечено «историческая справка»

## 7. Закрытие

- [x] 7.1 `openspec archive remove-laya-triage --yes`, `pnpm spec:check` — изменение лежит в `openspec/changes/archive/2026-10-01-remove-laya-triage` (коммит `b7dcb1ed`); `pnpm run spec:check` 2026-10-11: 19 passed, 0 failed
- [x] 7.2 Итоговый поиск `laya|triage` по списку допустимых остатков — поиск повторён 2026-10-11; по решению координатора список в плане расширен для отказа от удалённых ключей, совместимости со старой историей, неизменной версии вопросов `laya-questions-2`, исторических решений и свидетельств; коммит-привязанные записи `.gitleaksignore` сохранены. Совпадение подстроки в `displayable` (`apps/cli/src/ui-context-source.ts`) не относится к удалённому потоку. Файлов вне списка нет; код не менялся
- [ ] 7.3 Полный набор проверок, независимое ревью итогового SHA, CI, проверка на копии рабочей истории владельца — вне репозитория: ревью итогового SHA, пайплайн CI и копия `~/.code-scanner/history.db` владельца из Git не восстанавливаются
