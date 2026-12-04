# Задачи дельты 2026-10-05-dashboard-tree-inspector

## 1. Инспектор находки

- [x] 1.1 Словарь `model/finding-explain.ts` (`kind → {why, fix}` на все
      8 видов, fallback по детектору) и длина маски — сначала падающий тест.
- [x] 1.2 Карточка `finding-card.tsx` как `<details>` (порядок Why →
      Found → In context → Do → Technical details, первая открыта),
      шапка `file-inspector.tsx` (потоки, `errorCode`, `skipReason`,
      `piStatus/piReason`; сводка папки) — падающие тесты, коммиты поимённо.
- [x] 1.3 Контекст строки: `DashboardApi.context`, guard `asContext`,
      маркер `X-Codescan-Request: 1` в `http-api.ts`, `model/context-window.ts`
      (окно маски по code points), `model/context-errors.ts` (английские
      тексты кодов), `hooks/use-finding-context.ts` (память компонента,
      игнор устаревших), `context-block.tsx` (`<ol>`, `aria-current`,
      скелет `motion-safe:`, копирование без номеров), подтверждение high
      до запроса, `context: boolean` из `/api/health` (кнопки нет при
      `false`), `j`/`k`/`c`/Esc на контейнере списка, токены `--code-bg` /
      `--code-hit` (+ `--color-*`, контраст ≥ 4.9:1), строка `finding-row.tsx`
      (вид → файл:строка → маска → поток).

## 2. Master–detail

- [x] 2.1 Опциональный `onOpenInspector` в `FindingRow`/`FindingsTable`
      (viewer) вместо inline-деталей; в каталоге дашборда — кнопка
      «Open in inspector» (`?file=`), `FileDrawer` дашборда удалён.
- [x] 2.2 Сетка `lg:grid-cols-[minmax(320px,2fr)_3fr]`, липкий инспектор;
      на узком экране — `ModalFrame` с «← Files»; тест узкого экрана.

## 3. Лента и гейты

- [x] 3.1 Токен `--run` в `tokens.css` (+ `--color-run`), контраст-тест
      (run на bg/surface ≥ 4.5:1), заливка `NightScale` и бейдж `running`,
      `aria-valuetext` словами.
- [x] 3.2 Одна скрытая `role=status` с дросселем 10 с и срочными событиями
      (модель `live-announce.ts`), `EtaLine` без роли, сводка severity,
      двухшаговый `Stop scan` только в ленте, `Stop` убран из шапки.
- [x] 3.3 `gate-lanes.tsx` списком, `phase-log.tsx` в закрытом `<details>`
      с дедупом; прочие `role=status` сняты.

## 4. Процент по папке и перечитывание

- [x] 4.1 `planned(id)` в `DashboardApi`, `http-api.ts`, guard, тип;
      404 → `null` (есть / 404 / malformed — тесты).
- [x] 4.2 `folder-progress.ts`, `◐ 63%` и мини-полоса в строке дерева,
      `truncated` → «tree limited to 20 000 files», без плана — «N checked».
- [x] 4.3 Опрос каталога раз в 5 с при живом скане (fake timers, один
      запрос в полёте), `planned` один раз на скан, файлы страницами по 5000,
      `useDeferredValue` на строках.

## 5. Навигация, тема, даты

- [x] 5.1 `<nav aria-label="Main">` с `aria-current`, общий `onNavigate`
      с пропуском модификаторов (Cmd+клик — pushState-шпион).
- [x] 5.2 Кнопка-цикл темы, даты `en-GB`, `CopyPath` у строк истории
      и шапки скана (тихий при отсутствии clipboard).

## 6. Projects

- [x] 6.1 `model/projects.ts` (группировка, дельта, спарклайн-данные),
      `views/projects-view.tsx` (карточки, «Open», «Scan now» с `path`),
      группы `<details>` в истории, `view: "projects"` в URL и пункт в `<nav>`.

## 7. Проверки

- [x] 7.1 Корневые `format:check`, `lint`, `typecheck`, `spec:check`,
      `repo:lint`, `lang:check`, `build`, `test` — выполняет координатор
      или следующий шаг; незапущенное называется в отчёте.
