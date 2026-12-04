# Удаление потока Laya и режима Pi triage — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development
> (или executing-plans). Шаги записаны чекбоксами; каждый шаг проверяется
> своими командами и сдаётся отдельным коммитом. План сам по себе не
> подтверждает прохождение проверок.

**Решение:** ADR `docs/adr/0009-remove-laya-and-triage.md` (замер: Laya даёт
+0,88 случая из 60 поверх Pi и 0 с учётом категории; triage не принят —
ADR 0008). **Спека:** `openspec/changes/remove-laya-triage/`.
**Задача бэклога:** TASK-134.20. **Основа:** `origin/main` `3e4e329`,
рабочее дерево `.worktrees/rmlaya`, ветка `feat/remove-laya-triage`.

**Цель:** убрать поток `laya` и режим `--pi-mode triage` вместе с бенчмарком
C9 и демо `triage`, не сломав существующие `history.db`, старые отчёты и
прерванные прогоны `full`; единственный режим Pi — `full`.

**Архитектура:** шаги идут последовательно, потому что делят `args.ts`,
`scan-types.ts` и историю. Шаг 0 фиксирует совместимость на текущем main,
шаги 1–2 удаляют режим, затем поток, шаг 3 сужает запись и сохраняет чтение,
шаги 4–6 чистят интерфейсы, инструменты и документы (4 и 5 после шага 2, 6
можно вести параллельно после шага 2 в отдельном worktree), шаг 7 закрывает.

**Доставка:** одна MR на ветку, по коммиту на шаг; промежуточные состояния
(например, дашборд между шагами 1 и 4) в main не попадают, поэтому порядок
шагов диктуется удобством ревью и общим gate, а не совместимостью между MR.

**Стек и среда:** Node `>=26 <27`, pnpm `12.5.1`, TypeScript. Тесты и живые
пробы — с временными `HOME`/`TMPDIR` и `LANG=C`. Корневой `pnpm-lock.yaml` не
менять: Laya-специфичных зависимостей нет (HTTP на `fetch`).

## Решения, заложенные в план

| Область              | Решение                                                                                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| История              | Схема v8, без V9; V7/V8 неизменны; `laya_assessments` остаётся, не пишется; значения только читаются (`classifier-sensitive`, `laya`, причины отбора, `piReviews`, `triage`)                                                                  |
| Отпечатки            | Хэш конфигурации и снимок запроса сохраняют литералы `piMode:"full"`, порог по умолчанию, `laya:null` (как `judge:"off"`); иначе сбросятся кэш и возобновление                                                                                |
| Формат отчёта        | `findings.json` остаётся v2; не пишутся `layaAssessments` и порог; режим — константа `full`; `notSelected` — 0; `timings` без `layaCallMs`                                                                                                    |
| Флаги                | `--pi-mode`, `--pi-triage-threshold`, `--streams laya`: exit 2, «removed (ADR 0009)»                                                                                                                                                          |
| Конфигурация         | Ключи `laya`, `piMode`, `piTriageThreshold` остаются в `ROOT_KEYS` как «присутствует»; ветка в `scan-input.ts`: в `--config` exit 2 с ключом; в авто-обнаруженном — предупреждение и игнор (иначе чужой репозиторий перестанет сканироваться) |
| Переменные окружения | `CODE_SCANNER_LAYA_*` молча игнорируются                                                                                                                                                                                                      |
| Возобновление        | `triage` и `laya` читаются, не возобновляются (явная ошибка); `full` возобновляется                                                                                                                                                           |
| Бенчмарки и демо     | Удаляются целиком; доказательства — ADR 0008/0009, бэклог, git (метка `archive/laya-triage-last`)                                                                                                                                             |

## Общий набор проверок (gate)

Выполняется из корня рабочего дерева; код выхода каждой команды записывается
в отчёт шага. Незапущенная проверка не считается пройденной.

```bash
export LANG=C HOME="$(mktemp -d)" TMPDIR="$(mktemp -d)"
pnpm install --frozen-lockfile
pnpm format:check && pnpm lint && pnpm typecheck && pnpm spec:check \
  && pnpm repo:lint && pnpm build && pnpm test
```

Точечно допустимы `pnpm --filter <пакет> test` и
`pnpm --filter <пакет> exec vitest run <путь>` (из корня vitest берёт
устаревший `dist/`). Промежуточные шаги обязаны проходить весь gate, потому что
гейты проверяют типы всего репозитория.

## Допустимые остатки `git grep -il 'laya\|triage'` в конце

Приёмка каждого шага — сужающийся список ниже. После шага 7 остаются только:

- `openspec/changes/archive/**`, `docs/adr/0001,0004,0005,0008,0009,0010,0012,0013,0014` и
  строки про ADR 0008 и 0009 в `docs/adr/README.md` (решения и их история);
- `docs/superpowers/plans/2026-09-24-laya-stream.md` (баннер),
  `docs/superpowers/plans/2026-10-01-pi-batch-review.md` (ссылка на архивный корпус) и этот план;
- `.gitleaksignore` (коммит-привязанные записи истории);
- `docs/evidence/live-canary.md` (исторические свидетельства, если упоминание
  в прошедшем времени и датировано);
- `docs/evidence/pi-gate-stage-1.md`, `tools/pi-gate-benchmark/evidence-template.md`,
  `packages/detectors/src/pi-gate/pi-gate.adapter.ts` и `pi-gate.questions.ts`
  (происхождение протокола и неизменная версия вопросов `laya-questions-2`);
- `docs/removed-terms.txt` (список удалённых терминов для проверки документации);
- код чтения устаревших данных и его тесты: `packages/history/src/**`
  (перечисления причин и видов), `packages/core/src/domain/finding-kind.ts`,
  `packages/history/src/summary-decode.ts`, `apps/cli/src/args-parse.ts` и
  `scan-input.ts` (сообщения «удалено» про флаги и ключи), `packages/e2e` (проверка старой базы);
- дополнение после финального ревью: ещё файлы, которые читают старые данные
  или отклоняют удалённые ключи, и потому законно содержат слова `laya` и
  `triage`:
  - `apps/cli/src/ui-export-pi.ts`, `ui-resume-fingerprint.ts`,
    `ui-api.ts`, `ui-api-status.ts`, `scan-input-merge.ts`, `request-fingerprint.ts` (константы
    отпечатка, золотые значения не меняются);
  - `packages/core/src/infrastructure/config-file-parse.ts`, `config-file-parse-removed.ts`,
    `packages/core/src/application/scan-config.ts`,
    `stream-config-hash.ts`, `scan-types.ts` (вариант `triage` для старых
    сводок), `packages/core/src/domain/verdict.ts`;
  - `packages/report/src/remediation.ts`, `apps/viewer/src/catalog-summary.tsx`,
    `finding-labels.ts`, `pi-reason.ts`;
  - `apps/dashboard/src/api/c8-response-guards.ts` (защита ответов для
    старых данных);
  - `openspec/config.yaml`;
  - тесты всех перечисленных файлов и тесты, которые проверяют отказ
    «удалено (ADR 0009)» или чтение старых данных (`*.test.ts`, `*.test.tsx`
    в `apps/**`, `packages/**`, `tools/**`);
- `openspec/specs/**`: только слова про устаревшее чтение, ошибки «удалено»,
  отсутствие удалённых полей и неизменную версию вопросов гейта;
- `docs/architecture.md`, README, ONBOARDING: удаление по ADR 0009 и описание
  совместимости со старой историей (`laya_assessments` только для чтения).

Совпадение подстроки в `displayable` (`apps/cli/src/ui-context-source.ts`)
не относится к удалённому потоку; при сверке слов его исключают.

Любой иной файл — дефект шага.

---

### Шаг 0: защита совместимости на текущем main

Поведение не меняется. Тесты должны пройти на main до правок и оставаться
зелёными на каждом последующем шаге; они — единственное доказательство, что
старые данные открываются.

**Файлы:**

- Создать: `packages/history/src/legacy-v8.fixture.ts` (SQL-операторы, не `.db`:
  `*.db` не коммитятся) и `packages/history/src/legacy-v8.test.ts`.
- Создать: `packages/core/src/application/stream-config-hash.golden.test.ts`;
  `apps/cli/src/request-fingerprint.golden.test.ts`.
- Изменить: тест чтения кэша (`cache.adapter.test.ts`), `summary-decode`,
  `apps/viewer/src/report-data` (тесты) — по одному случаю со старыми данными.

- [ ] **0.1 Фикстура истории.** Текущим писателем создать базу v8 с прогоном
      `triage`: находка `classifier-sensitive` потока `laya`, файлы с причинами
      `laya-threshold`, `agw-oss-finding`, `first-phase-uncertain`,
      `pi-not-selected`, строка `laya_assessments`, `piReviews`, `summary_json` с
      `pi.piCoverage.mode:"triage"`, `layaAssessments`, `timings.layaCallMs`;
      выгрузить как SQL-операторы синтетических данных в фикстуру. Тест:
      применить операторы к чистой базе (миграции V1–V8), открыть историю,
      прочитать список сканов, скан, файлы, находки, сводку, выгрузить отчёт;
      проверить значения и что строка `laya_assessments` на месте.
- [ ] **0.2 Золотые отпечатки.** Тест фиксирует литералы: `streamConfigHash` и
      отпечаток запроса `request/v3` для конфигурации по умолчанию и для `full` с
      `agw,pi,oss`; те же значения обязаны сохраниться после шагов 1–2.
      Дополнительно — снимок `request_json` старого прогона `full` проходит
      сверку возобновления.
- [ ] **0.3 Чтение остального.** Запись кэша с `classifier-sensitive`, `findings.json`
      v2 с `layaAssessments` и `coverage.mode:"triage"` (просмотрщик), `summary_json`
      с `layaCallMs` — читаются без ошибки.
- [ ] **0.4 Проверка и коммит.**

```bash
pnpm --filter @codescan/history exec vitest run src/legacy-v8.test.ts
pnpm --filter @codescan/core exec vitest run src/application/stream-config-hash.golden.test.ts
pnpm --filter @codescan/cli exec vitest run src/request-fingerprint.golden.test.ts
# затем общий gate
```

Ожидание: всё зелёное на main без правок кода. Коммит
`test: pin legacy history, fingerprint and report compatibility`.

---

### Шаг 1: удалить режим triage (поток laya пока на месте)

**Файлы (удалить):** `packages/detectors/src/pi/pi-triage-*.ts`,
`pi.triage-adapter.ts`, `pi.triage-contract.ts`, `pi.triage.test.ts`,
`corp-secret-triage.md`; `packages/core/src/application/scan-triage*.ts`;
`.gitleaksignore` строки 25-29 (комментарий и четыре записи
`pi.triage.test.ts`; строки 12-15 коммит-привязанные, остаются).

**Файлы (изменить):** `packages/detectors/src/pi/pi.detector.ts`,
`skill-invocation.ts`, `pi.adapter.ts` (убрать `piTriageSkillPath`, стр. 39),
`pi.constants.ts` (стр. 18), `verdict-schema.ts` (стр. 82, 116),
`pi-verdict-attempts.ts` (стр. 32), `packages/detectors/src/index.ts`;
`packages/detectors/scripts/copy-pi-assets.ts` (стр. 13: убрать
`corp-secret-triage.md` из списка копирования, иначе падает сборка) и
`copy-pi-assets.test.ts`; `packages/core/src/application/scan-orchestrator.ts`,
`scan-pipeline.ts`, `scan-types.ts`, `scan-config.ts`, `group-scan.ts`,
`scan-pack.ts`, `scan-aggregation.ts`, `scan-two-phase.ts`,
`scan-two-phase-merge.ts`, `scan-dispatch.ts` (стр. 37), `scan-progress.ts`
(стр. 125), `pi-review-link.ts`; `packages/core/src/browser.ts` (стр. 5,
`DEFAULT_PI_TRIAGE_THRESHOLD`), `packages/core/src/index.ts` (стр. 7);
`apps/dashboard/src/hooks/use-scan-form.ts`, `model/scan-request.ts`,
`views/new-scan-view.tsx` (дашборд не должен предлагать `triage`, который
сервер отвергает); `apps/cli/src/args.ts`, `args-parse.ts`,
`scan-input.ts`, `scan-command.ts`, `run-report*.ts`, `request-fingerprint.ts`,
`ui-pi-settings.ts`, `ui-dto.ts`, `ui-resume-fingerprint.ts`;
`packages/core/src/infrastructure/config-file-parse.ts` (ключи остаются в
`ROOT_KEYS`);
`tools/demo*.ts` (убрать режим `triage`, скрипт `demo:triage`).

- [ ] **1.1 Падающие тесты (поведение).** `--pi-mode triage`, `--pi-mode full`,
      `--pi-triage-threshold 0.3` → exit 2 с сообщением «removed» и ссылкой на ADR
      0009 (не справка о неизвестном флаге); ключи `piMode`, `piTriageThreshold` в
      `--config` → exit 2 с ключом; в авто-обнаруженном конфиге — предупреждение
      и игнор, скан идёт; `ui-pi-settings` отклоняет `piMode:"triage"`;
      возобновление прогона `triage` отклоняется явной ошибкой до чтения
      результатов, прерванный `full` возобновляется.
- [ ] **1.2 Реализация.** Без нового модуля (core не импортирует cli): ключи
      `laya`, `piMode`, `piTriageThreshold` остаются в `ROOT_KEYS` как
      «присутствует»; в `scan-input.ts` (`untrustedFileConfig`, стр. 90-120,
      уже предупреждает о них) ветка «`--config` и ключ присутствует → `config
error`, exit 2»; флаги `--pi-mode`, `--pi-triage-threshold` — три строки
      «removed (ADR 0009)» в `args-parse.ts` (стр. 41-42, 111-116) вместо
      `piModeFlag`.
      Отпечатки: оставить литералы `piMode:"full"`, порог по умолчанию — с
      комментарием по образцу `judge:"off"`. Отчёт и сводка: `mode:"full"`,
      `notSelected:0`, порог не пишется. Состояние `not-selected` и причина
      `pi-not-selected` больше не создаются (чтение — шаг 3). `detectorVersion` Pi
      не менять: путь `full` не меняется, кэш остаётся валидным (проверка:
      золотые тесты шага 0).
- [ ] **1.3 Проверка.** Золотые тесты шага 0 зелёные без правки значений;

```bash
pnpm --filter @codescan/detectors test && pnpm --filter @codescan/core test && pnpm --filter @codescan/cli test
# затем общий gate
git grep -il 'triage' -- packages/detectors packages/core/src/application apps/cli/src ':!*test*'
```

Последняя команда — только сообщения «removed» в `args-parse.ts`,
`scan-input.ts` и разбор чтения (шаг 3).
Коммит `refactor(pi): remove triage mode`.

---

### Шаг 2: удалить поток laya

**Файлы (удалить):** `packages/detectors/src/laya/` (10 файлов),
`packages/core/src/application/laya-assessment*.ts`,
`scan-laya-boundary.test.ts`, `packages/core/src/infrastructure/config-file-parse-laya.ts`,
`apps/cli/src/laya-config*.ts`, `ui-laya.ts`, `packages/e2e/src/laya.e2e.test.ts`.

**Файлы (изменить):** `packages/core/src/domain/finding-kind.ts`
(`DETECTOR_IDS` без `laya`; `classifier-sensitive` остаётся с пометкой
«устарел, только чтение»), `verdict.ts`, `detector.port.ts`,
`detector-outcome*.ts`, `safe-diagnostic-codes.ts`, `stream-config-hash.ts`
(литерал `laya:null` остаётся), `cache.port.ts`, `cache.adapter.ts`,
`scan-stream-resume.ts`, `config-file-parse.ts`, `packages/detectors/src/index.ts`,
`shared/http-body.ts`, `shared/utf16-boundary.ts` (если остаётся единственный
потребитель — проверить `pnpm exec knip`), `apps/cli/src/wire-detectors.ts`,
`preflight.ts`, `ui-preflight.ts`, `ui-add-stream-launch.ts`,
`ui-scan-prepare.ts`, `ui-streams.ts` (стр. 26), `scan-command.ts`,
`packages/core/src/application/index.ts`, `eslint-config/boundaries.ts`
(`detectorStreams` без `laya`).

- [ ] **2.1 Падающие тесты.** `--streams laya` и `streams:["laya"]` в `--config` →
      exit 2 «removed»; в авто-конфиге — игнор с предупреждением; дашборд-запрос
      с потоком `laya` отклонён; прогон `agw,pi,oss` не меняет находок и отпечатков
      (золотые тесты); дозапуск потока на старом скане с `laya` в списке потоков
      не падает при чтении.
- [ ] **2.2 Реализация.** Идентификатор `laya` остаётся допустимым в
      сохранённых данных (`DETECTOR_ID_PATTERN` его принимает): запретить его
      только как выбираемый поток. Зарезервировать `laya` от пользовательских
      детекторов (`custom-specs.ts`), чтобы новый пользовательский поток не занял
      идентификатор прежних находок.
- [ ] **2.3 Проверка.**

```bash
pnpm exec knip            # без --production: поиск осиротевшего кода
# затем общий gate
```

Ожидание: `knip` без осиротевших файлов; золотые тесты шага 0 зелёные.
Коммит `refactor(laya): remove the laya stream`.

---

### Шаг 3: история, отчёт, сводка

**Файлы:** `packages/history/src/history-schema.ts` (только комментарий к V7),
`history-finding-rows.ts`, `history-rows.ts`, `file-write-statements.ts`,
`file-writes.impl.ts`, `scan-run-statements.ts`, `scan-runs.queries.ts`,
`open-history.ts`, `history-store.ts`, `summary-decode.ts`;
`history-types.ts` (стр. 77), `scan-request-json.ts` (стр. 19),
`history-reset.ts` (стр. 165), `request-decode.ts` (стр. 40: валидатор
`piMode` читает старый `request_json` — оставить `triage` как читаемое);
`packages/report/src/report-writer.ts`, `sarif.ts`, `remediation.ts`,
`summary.ts`; `apps/cli/src/ui-export-*.ts`, `ui-read*.ts`, `ui-job.ts`
(стр. 79-90), `ui-read-routes.ts` (стр. 94-102, `store.layaAssessment`);
`packages/e2e/src/e2e-harness.ts` (стр. 69, `layaAssessments: []`) и
`packages/e2e/src/golden/findings.json` (стр. 213: золотой файл расходится,
как только писатель перестаёт писать поле; обновить вместе, формат v2).

- [ ] **3.1 Падающие тесты.** Новая база после прогона `pi`: нет строк
      `laya_assessments`, причины файлов только `full-mode` либо
      технический пропуск или ошибка; отчёт без `layaAssessments` и порога;
      `decodeSummary` принимает `timings` без `layaCallMs` и со старым
      `layaCallMs`; `findings.db` выгрузки старого скана не падает.
- [ ] **3.2 Реализация.** Писатель не пишет оценки и устаревшие причины;
      читатель принимает прежние перечисления (разделить константы: «пишутся»
      и «читаются»). V7 и V8 не редактировать, таблицу не удалять. Строка
      `piReviews` читается, но не пишется.
- [ ] **3.3 Проверка.** `legacy-v8.test.ts` зелёный; ручная проверка на копии
      базы (см. шаг 7.4).

```bash
pnpm --filter @codescan/history test && pnpm --filter @codescan/report test
# затем общий gate
```

Коммит `refactor(history): write only live values and keep legacy reads`.

---

### Шаг 4: просмотрщик и дашборд

**Файлы:** `apps/viewer/src/laya-assessment.tsx`, `laya-narrow.test.tsx`,
`pin-status.tsx`, `file-drawer.tsx`, `files-pane.tsx`, `catalog-summary.tsx`,
`finding-labels.ts`, `model.ts`, `pi-reason.ts`, `report-data.ts`;
`apps/dashboard/src/api/*`, включая `c8-response-guards.ts` (принимает
`mode:"triage"` — оставить как чтение старого, в допустимых остатках), `components/pin-hint.tsx`,
`components/catalog-view.tsx`, `model/file-adapter.ts`, `views/new-scan-view.tsx`; `hooks/use-scan-form.ts` и `model/scan-request.ts`
(правка перенесена в шаг 1, здесь только добить остатки).

- [ ] **4.1 Тесты.** Нет переключателя `laya`, режима и порога; ящик файла без
      оценок Laya; старые отчёты (фикстуры `findings.json` v2 с Laya и
      `triage`) открываются, находка `classifier-sensitive` видна с прежней
      подписью, подпись «Pi mode: triage» для старых данных сохраняется.
- [ ] **4.2 Проверка в браузере.** Для изменений интерфейса — `agent-browser`
      (`AGENT_BROWSER_SESSION` по правилам владельца): экраны «новый скан»,
      каталог, ящик файла, сводка; скриншот целиком, без обрезок и наложений.
- [ ] **4.3 Gate**

```bash
pnpm --filter @codescan/viewer test && pnpm --filter @codescan/dashboard test
# затем общий gate
```

Коммит `refactor(ui): remove laya and triage surfaces`.

---

### Шаг 5: инструменты и строковые ссылки на пути

Typecheck строковые пути не ловит: каждую ссылку ниже проверять поиском.

- [ ] **5.1 Удалить:** `tools/benchmark/`, `tools/triage-benchmark/`,
      `tools/demo-laya-pins*.ts`, `tools/demo-report-laya-validation.ts`; в
      `tools/demo*.ts` (`demo-config`, `demo-runtime`, `demo-report*`,
      `demo-report-pi*-validation`) убрать Laya и `triage`.
- [ ] **5.2 Строковые ссылки:** `package.json` (скрипты `typecheck`
      — два вызова `tsc6 -p tools/benchmark/...`, `tools/triage-benchmark/...`;
      `corpus:c9`; `demo:triage`), `knip.json`, `vitest.base.config.ts`,
      `eslint-config/core.ts`, `eslint-config/boundaries.ts`,
      `tools/lang-check.mjs` (запись `triage-benchmark\/`), `.gitleaksignore`
      (строки 33-35: `tools/triage-benchmark/bank-hold-borderline.fixture.ts:gitlab-pat:209`
      и `bank-tuning-borderline.fixture.ts:private-key:291` с комментарием;
      после правок — `gitleaks dir` на снимке `git archive HEAD`), `.gitlab-ci.yml`, `tools/tsconfig*.json`.
- [ ] **5.3 Проверка.**

```bash
git grep -n 'tools/benchmark\|triage-benchmark\|corpus:c9\|demo:triage\|demo-laya' -- . ':!openspec/changes/archive' ':!docs/adr' ':!docs/superpowers/plans'
pnpm exec knip              # без --production: нет осиротевших devDependencies
pnpm install --frozen-lockfile   # lockfile не меняется (git diff --exit-code pnpm-lock.yaml)
# затем общий gate
```

Ожидание: поиск пуст; `git diff --exit-code pnpm-lock.yaml` равен 0. Если
`knip` назовёт зависимость, которой пользовались только удалённые инструменты,
— указать её в отчёте и убрать вместе с lockfile отдельным коммитом по
решению владельца (правило: lockfile не менять без необходимости).
Коммит `chore(tools): remove the C9 benchmark and laya demo`.

---

### Шаг 6: документация (параллельно после шага 2)

Документы — русская проза (`pnpm lang:check`). Ничего не переписывать
задним числом: исторические документы получают баннер.

- [ ] **6.1 Живые инструкции:** `README.md`, `ONBOARDING.md` (52 упоминания:
      установка `laya-serve`, закрепление пинов, демо), `docs/architecture.md`
      (31 упоминание: слои, потоки, инварианты), `AGENTS.md`, `CONTRIBUTING.md`,
      `.env.example` (блок `CODE_SCANNER_LAYA_*`), `openspec/config.yaml`
      (описание потоков и правило proposal про сервис laya),
      `.devin/skills/repository-audit/SKILL.md`,
      `.gitlab/issue_templates/feature-request.md`, `packages/detectors/readme.md`.
      Идентификаторы потоков: `agw`, `pi`, `oss`, `custom`.
- [ ] **6.2 Исторические:** баннер в
      `docs/superpowers/plans/2026-09-24-laya-stream.md` (спека `detector-laya`
      снята, ссылка на ADR 0009), одна строка в ADR 0001/0004/0005 при
      необходимости и `docs/evidence/live-canary.md`.
- [ ] **6.3 Проверка.**

```bash
LANG=C pnpm lang:check && pnpm format:check
git grep -il 'laya\|triage' -- '*.md' ':!openspec/changes/archive' ':!docs/adr' ':!docs/superpowers/plans'
```

Ожидание: в выводе только строки «удалено, ADR 0009». Прогон Russian-текстов
через `ru-check` и `logika` до сдачи. Коммит `docs: remove laya and triage from live docs`.

---

### Шаг 7: закрытие

- [ ] **7.1 Архив изменения.**
      `openspec archive remove-laya-triage --yes` (в `.openspec.yaml` изменения
      `retire_capabilities: true` — спеки `detector-laya` и `triage-benchmark`
      снимаются целиком), затем `pnpm spec:check`.
- [ ] **7.2 Итоговый поиск.** `git grep -il 'laya\|triage'` сверить со списком
      допустимых остатков; любой иной файл — дефект.
- [ ] **7.3 Полный gate** на итоговом SHA плюс `pnpm coverage`; отчёт с командами
      и кодами выхода.
- [ ] **7.4 Рабочая копия владельца.** Скопировать `~/.code-scanner/history.db`
      (только чтение, во временный каталог, `CODESCAN_HISTORY_PATH` на копию):
      открыть историю собранной программой, список сканов, открыть старый
      скан с Laya/triage, выгрузить отчёт; прерванный `full` — возобновить на
      копии. Реальные `~/.code-scanner`, `~/.codex`, `~/.claude` не менять.
- [ ] **7.5 Метка и ревью.** Перед слиянием поставить метку
      `archive/laya-triage-last` на `3e4e329` (последний коммит с кодом);
      независимое ревью итогового SHA другой моделью вместе с ponytail; зелёный CI
      на этом SHA; повтор проверок на merge-коммите main.

## Риски и шаги закрытия

- Строгие `oneOf` при чтении старых причин и видов: шаги 0.1, 3.
- Смена хэша или отпечатка: шаг 0.2, литералы в шагах 1–2.
- Авто-обнаруженный конфиг с `piMode`/`laya`: шаг 1.1.
- Декодер сводки без `layaCallMs`: шаг 3.1.
- Строковые ссылки на пути: шаги 5.2–5.3.
- `custom`-детектор с идентификатором `laya`: шаг 2.2.
- Внешние читатели `findings.json` не проверены: поля только удаляются,
  версия 2 сохранена, записано в ADR.
