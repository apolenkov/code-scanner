# CONTRIBUTING

Руководство для тех, кто меняет code-scanner. Спецификация поведения живёт в
`openspec/specs/`. Закрытый план из `openspec/changes/` удаляется после
переноса требований в `openspec/specs/`; принятые дельты хранит история Git. Если код расходится с требованием, исправьте код; если требование
устарело, сначала обновите его через OpenSpec.

## Окружение

- Node `>=26 <27` (`.nvmrc`), pnpm `12.12.0` (`corepack enable` или
  `packageManager` поле).
- `pnpm install` — всё остальное через корневые скрипты.
- `pnpm build` собирает CLI, `apps/viewer` и `apps/dashboard`. После сборки
  дашборд запускается командой
  `pnpm cli ui`; глобальная установка не нужна.
- `gitleaks` нужен для `pnpm test` и потока `oss`. Остальные внешние бинари — только своим потокам:
  `pi`. Набор потоков по умолчанию — локальный `oss`; `agw` и `pi`
  включаются явно через `--streams` или файл из `--config`; конфигурация
  внутри проверяемого репозитория их не включает.

## Локальные проверки и запросы на слияние

Изменения направляйте в ветку `main` через запрос на слияние
(pull request, PR) в `github.com/apolenkov/code-scanner`. CI — GitHub Actions
(ADR 0026), все workflow запускаются только вручную. `ci.yml`
(`gh workflow run ci.yml`) проверяет Gitleaks по дереву и всей истории,
`pnpm audit`, форматирование, линтер, `ls-lint`, `spell`, типы, `layers`, `copies`, `spec:check`,
`repo:lint`, `docs:links`, сборку, smoke собранного CLI и `test:ci`.
Мутационные тесты (`.github/workflows/mutation.yml`) идут по ручному запуску
(`gh workflow run mutation.yml`) и в полном локальном наборе. Релизный архив
собирается локально.

Полный набор перед слиянием — `pnpm check:full` (Gitleaks по дереву и
истории, commitlint, audit, форматирование, линтер, `ls-lint`, `spell`, типы, `layers`, `copies`,
OpenSpec, `repo:lint`, сборка, smoke CLI, тесты с покрытием, mutation, ссылки,
диаграммы, scale-smoke). Нужны Gitleaks, lychee и headless-браузер; установка —
`pnpm exec puppeteer browsers install chrome-headless-shell` (или
`PUPPETEER_EXECUTABLE_PATH`), проверяется первым шагом.

Для локальной работы используйте SSH-ключ или `gh auth login`.
Не помещайте токены в URL удалённого репозитория, команды, файлы, обсуждения
или описания PR.

### Проверка PR

Откройте PR в `main`; сливайте после ревью и `pnpm check:full` на кандидате.

### Выпуск релиза

Релиз — аннотированный тег `vX.Y.Z` на `main` и собранный локально архив.
CI не собирает и не публикует архив и контрольную сумму; подпись выпуска
добавляет workflow `.github/workflows/release-sign.yml` — `cosign` в режиме
`keyless` по OIDC-токену GitHub Actions, без входа выпускающего и ключа.

Порядок и команды — в [docs/release/release.md, «Подпись и публикация»](docs/release/release.md#подпись-и-публикация): версия одним
коммитом (`version` в корневом `package.json`, `apps/cli/package.json`,
`CLI_VERSION` в `apps/cli/src/args/args.ts`), тег `vX.Y.Z` на `main`,
локальные сборка и `verify` архива во временном клоне, затем GitHub-релиз с
`.tgz` и `.sha256` (workflow `Release signature` добавит
`code-scanner-X.Y.Z.tgz.sigstore.json`). Релизы
`v0.3.1` и более ранние не подписываются; установка — в `ONBOARDING.md`.

### Git-хуки и сообщения коммитов

`pnpm install` ставит хуки lefthook (скрипт `prepare`, конфигурация `lefthook.yml`):

- pre-commit — `gitleaks`, `prettier --check`, оба прохода ESLint и `cspell`
  по проиндексированным изменениям, `ls-lint` и типы пакетов, которых касается
  правка, вместе с зависимыми от них;
- commit-msg — commitlint (`commitlint.config.ts`): Conventional Commits
  (плюс `merge:` и `Merge branch …`), scope из списка, заголовок до 100 знаков;
- pre-push — статические проверки всего репозитория по именам скриптов
  (`standards:verify`, `ls-lint`, `format`, `spell`, `copies`, `layers`,
  `unused`, `typecheck`, `lint`), затем `pnpm check:push`. Обычная ветка, какие
  бы файлы ни менялись: секреты и commitlint новых коммитов
  `origin/main..HEAD` и тесты затронутых пакетов через `--changed origin/main`
  вместе с полными наборами зависимых. Тесты и помощники, открывающие файлы
  напрямую, — при любой правке пакета; документы, картинки и README пакетов не
  затрагивают.

Полный набор с печатной причиной включается только при push в `main`, отсутствии
`origin/main` и сбое отбора; это шаги `pnpm check:full` параллельно, без mutation
и без статических проверок, которые хук уже выполнил. Долгое никуда не делось и
имеет место запуска: тесты и покрытие всех пакетов (`test:ci`), сборка и smoke
CLI — в `pnpm check`, `pnpm check:full`, push в `main` и CI; Gitleaks по дереву и
истории, audit, `spec:check`, `repo:lint`, ссылки, диаграммы и scale-smoke — в
`pnpm check:full`, push в `main` и CI; mutation — в `pnpm check:full`
(`--full`, обязателен перед слиянием) и workflow `Mutation`. Правка настроек,
lock-файла, `tools/`, хуков, корневых файлов, документации и OpenSpec полный
набор не запускает. Перед отправкой дерево и индекс должны совпадать с
`HEAD` по отслеживаемым файлам, а неотслеживаемых исходников в пакетах быть не
должно; иначе хук останавливается со списком. Без `origin/main` commitlint проверяет последний
коммит. Отправляемый коммит должен совпадать с `HEAD` (теги
разыменовываются); push только удалений проходит одни статические проверки. Пропусков по `CI`
или переменным агента нет.

Хуки ставятся в общий каталог git и работают во всех рабочих деревьях
(`.worktrees/*`) без отдельной установки.

### Проверка закрытых имён

Тест `tools/repository/stop-list.test.ts` сверяет отслеживаемые файлы со
списком имён. Путь задаёт `CODESCAN_PRIVATE_IDENTIFIERS` (пробелы и
символическая ссылка допустимы), иначе
`~/.config/code-scanner/private-identifiers.json`; файл в репозитории
запрещён. Формат — JSON-массив непустых строк без лишних полей. Битый список,
пустой или нечитаемый файл роняют тест; при явном пути отсутствие файла тоже
роняет его без содержимого в сообщении. Без переменной и файла тест сообщает
одной строкой о пропуске; `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1` требует
файл. Хуки передают путь шагу `test:ci`. Находка печатает номер записи и
`путь:строка` без имени.

## Правила кода

`pnpm lint` запускает ESLint со строгим стандартом TypeScript
(`strictTypeChecked`, `stylisticTypeChecked`, плагины `functional`, `sonarjs`,
`simple-import-sort`, `project-structure`), проход с `--no-inline-config` и
проверку дерева папок. Имена файлов проверяет `pnpm ls-lint`. Внутри функций разрешены циклы, `let` и
изменение локальных массивов, `Map` и `Set`; `functional/no-loop-statements`
и `functional/immutable-data` не включены, `functional/no-let` включён с
`allowInFunctions: true`. Запрещены `let` и `var` на верхнем уровне модуля,
присваивание параметрам и их полям (`no-param-reassign` с `props: true`),
классы и `this`. Встроенные `eslint-disable`, `@ts-ignore`
и `prettier-ignore` запрещены (`noInlineConfig`); точечные исключения — только
в `eslint-config/exceptions.ts` с причиной, и остаются они лишь для требований
внешних инструментов. Prettier (`prettier.config.ts`) — ширина 100. История
подавлений — [ADR 0007](docs/adr/0007-lint-suppression-guard.md).

Директива `@ts-expect-error` запрещена также в тестах и фикстурах.
Доменный и прикладной слои, а также нетестовый код детекторов используют
статические объявления импортов, включая `import type`: выражения `import()`
и типы вида `import("…").Type` или `typeof import("…")` не проходят проверку.
В тестах и скриптах детекторов относительные типы импорта также используют
статические объявления, чтобы их проверяло правило границ пакета.

- **Имена и структура**: `ls-lint` — kebab-case имён и тесты `*.test.ts`/
  `*.test.tsx`; `folder-structure.config.ts` описывает дерево папок;
  `tools/lint/structure-check.ts` ограничивает папку 12 TypeScript-файлами;
  нарушения исправляются переносом файлов.
- **Слои и проверки**: `pnpm layers` (dependency-cruiser и границы ESLint),
  `pnpm unused` (knip), `pnpm copies` (jscpd; файлы `*.test.ts` и `*.fixture.ts`
  исключены в самом скрипте, повторы в рабочем коде запрещены). Единый
  локальный гейт — `pnpm check`.

- **Код — только English**: идентификаторы, комментарии, сообщения
  ошибок, тесты. Документация (`docs/`, `openspec/`, корневые `*.md`) —
  русская проза, кроме английского `README.md` (русская копия —
  `README.ru.md`) и английского слоя `docs/en/` (его проверяет
  `tools/docs/docs-en.ts`). Контролирует `pnpm lang:check`;
  доменные данные (ФИО-фикстуры, списки маркеров) — в whitelisted файлах.
- **Onion-архитектура** enforced ESLint-boundaries: `core/domain` без
  импортов наружу; `core/application` без node builtins — только порты;
  адаптеры в `infrastructure`/`detectors`. Карта слоёв —
  `docs/architecture/layers-and-extension.md`.
  Проверка циклов охватывает `.ts` и `.tsx`. Интеграционные тесты, которые
  создают реальные файлы или процессы, располагаются в инфраструктуре;
  проверки доменного и прикладного слоёв сохраняют их запреты платформенных
  импортов.
- **Коммиты** — conventional-style (`feat(scope):`, `fix(scope):`,
  `docs:`, `test:`, `chore:`), один логический блок на коммит.
- **TDD по умолчанию**: сначала падающий тест, потом реализация.
  Конфигурация и прототипы — исключение, но результат проверяется всё
  равно.
- **Реальные git-фикстуры в тестах**: тесты, которые поднимают настоящий
  репозиторий (`git init/add/commit` в tmpdir), получают явный
  `describe(..., { timeout: 30_000 })`. Под нагрузкой хоста такие
  фикстуры уходят за 5-секундный дефолт vitest без дефекта продукта —
  образец: `git-discovery.adapter-real-git.test.ts`.
- **Покрытие**: `pnpm coverage` гейтит пакеты
  `{core,detectors,report,history,cli}`, приложения `{dashboard,viewer}` и
  каталог `tools/` (`tools/vitest.config.ts`) порогами из их `vitest.config.ts` —
  statements/lines/functions ≥ 90, branches ≥ 80; `core/src/domain/**`
  держит тот же пол на уровне отдельной директории. Новый код этих
  пакетов не должен опускать метрики ниже порога. Недостижимый
  защитный код (например, `??`-фолбэк после проверки длины) помечается
  `/* v8 ignore … */` с письменным обоснованием — не для разгона
  процентов, а чтобы реальный неприкрытый код оставался видимым.
- **Мутационный пилот**: `pnpm mutation` (Stryker, `packages/core/stryker.config.json`)
  мутирует `fusion.service.ts` и `masking.service.ts`; оценка ниже 85 даёт
  ненулевой код и валит `pnpm mutation` в полном наборе `pnpm check:full`. Тесты Stryker гоняет через
  `command`-раннер (`vitest run` с `vitest.mutation.config.ts`, только тесты этих двух
  модулей): `vitest-runner` 10.0.0 на Vitest 5 не выполняет тесты для большинства
  мутантов (см. `docs/evidence/ci-quality-gates.md`). Когда исправят
  апстрим, можно вернуть `vitest-runner`. При `perTest` текущий раннер видит весь набор как один тест. Расширять список `mutate` —
  отдельным решением. Разбор и решения детекторов `oss` (что считать находкой)
  мутирует отдельная команда `pnpm mutation:detectors`
  (`packages/detectors/stryker.config.json`, гейт `break: 90` — по замеру 24.12.2026 минимум 93,10, остаток выживших — эквивалентные мутанты и ветки только для Windows). Она долгая, поэтому в
  `check:full` не входит: запускайте её, когда меняете эти правила.
- **Обрыв мутаций**: Stryker работает в режиме `inPlace`, и при жёстком обрыве
  (`kill -9`) в `src/` остаётся изменённый им код. Поэтому перед прогоном закоммитьте свои
  правки. После обрыва посмотрите `git diff` и верните только тот пакет, который
  проверяли: `git checkout -- packages/core/src` или
  `git checkout -- packages/detectors/src`. Команда стирает все незакоммиченные
  правки в этой папке.

## Контракты, которые нельзя ломать

- Сканируются **только git-tracked** файлы (`git ls-files -s -z`).
- По умолчанию выдержки маскируются в артефактах и истории в единственной
  точке (`normalizeAll`). `--reveal` — opt-in: каталог отчёта может содержать
  открытый текст, а центральная история сохраняет метаданные без выдержек.
  Перепроверку найденного моделью новые прогоны не выполняют (старые отзывы
  `piReviews` читаются); отдельный «судья» в контракт не
  входит.
- `DetectorResult` — discriminated union (`ok`/`skipped`/`error`),
  детектор никогда не бросает наружу.
- Дочерние процессы — `spawn` без shell, env-allowlist, timeout→SIGKILL.
- report dir — `0700`, файлы — `0600`; `serve` слушает только
  `127.0.0.1`.
- `ui` слушает только `127.0.0.1` и по умолчанию требует токен,
  сгенерированный при запуске; `CODESCAN_UI_TOKEN` задаёт свой токен,
  `--no-auth` явно отключает проверку. Не используйте публичный прокси для
  открытия UI.

## Как добавить детектор

Основной путь описан в `docs/architecture/layers-and-extension.md` («Как добавить проверку»):
адаптер готового анализатора в `packages/detectors/src/<name>/`.
`customDetectors` для команды или HTTP-сервиса — необязательное расширение.
Оба пути используют порт `Detector`. Для custom-потока конвейер менять не
нужно; новый встроенный поток затрагивает несколько файлов — перечень в
`docs/architecture/layers-and-extension.md`.

## Процесс изменений (OpenSpec)

Изменение поведения → дельта-спека в `openspec/changes/` → реализация →
перенос требований в `openspec/specs/` и удаление плана → `pnpm spec:check`
зелёный. Актуальный источник требований — `openspec/specs/`. Крупные решения
фиксируются как ADR в `docs/adr/` (шаблон — в `docs/adr/README.md`).

## Документы не должны устаревать

Проверки ловят код, формат и язык, но не устаревший смысл. Поэтому:

- Убрал функцию, поток или термин: найди его в `README.md`, `ONBOARDING.md`,
  `docs/*.md`, `SECURITY.md` и этом файле, удали объяснения (одна
  строка со ссылкой на ADR допустима) и добавь имя в `docs/removed-terms.txt`.
  `pnpm repo:lint` падает, если термин остался в абзаце без ссылки на ADR.
- Добавил функцию, поток или экран: назови его в `README.md` или в
  профильном `docs/*.md` (что делает) и в
  `docs/architecture/architecture.md` и `docs/architecture/architecture-diagrams.md` (карта и схема),
  обнови схемы Mermaid и счётчики.
- Дельта OpenSpec: последний пункт `tasks.md` — «документы обновлены».
- Полный набор `pnpm check:full` выполняет audit, scale-smoke, lychee по
  локальным и внешним ссылкам (включая якоря заголовков), а также
  `pnpm docs:diagrams`.

## Отчёты и секреты

- Никогда не коммить `code-scanner-report-*/`, `*.db`, `.env*` —
  в `.gitignore`.
- Не вставлять реальные секреты/ФИО/домены в тесты, issues, логи —
  только синтетические фикстуры (см. `packages/e2e/src/build-corpus.ts`).
- О найденной в реальном репозитории утечке — см. `SECURITY.md`.
