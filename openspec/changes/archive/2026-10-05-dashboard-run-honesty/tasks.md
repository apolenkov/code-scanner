# Задачи дельты 2026-10-05-dashboard-run-honesty

## 1. Дельта OpenSpec

- [x] 1.1 Каталог `openspec/changes/2026-10-05-dashboard-run-honesty/`:
      `proposal.md`, `tasks.md`, `specs/dashboard-history/spec.md` с ADDED
      требованиями (честный итог, панель Tools, словарь ошибок, глифы
      и чипы) и MODIFIED блоками «Секции Problem spots и Tree»,
      «Лента скана и чтение гейтов», «Оценка времени и признак
      „нет движения“» (текущие блоки скопированы целиком, MODIFIED
      заменяет блок). Русская проза. Проверка `pnpm spec:check`.

## 2. Честный итог

- [x] 2.1 Красные тесты `model/run-outcome.test.ts`: Completed, Completed
      with errors, Nothing was checked, Stopped с settled, Failed, Running
      без процента, пустое покрытие у старых сканов.
- [x] 2.2 Код `model/run-outcome.ts` + `model/run-progress.ts` (settled
      минимума по потокам с clamp); `OutcomeBadge` в шапке деталей,
      строка итога; бейдж истории не тронут (нет покрытия).

## 3. Инструменты: состояния и панель

- [x] 3.1 Красные тесты `model/stall.test.ts` («поток ни разу не двигался»),
      `model/lane-state.test.ts` (состояние из счётчиков, готовый oss —
      done при живом скане), `model/tools-summary.test.ts` (порядок,
      settled минимума, причина словами, остаток).
- [x] 3.2 Код `model/stall.ts` (`sinceAt`), `model/lane-state.ts`,
      `model/tools-summary.ts`; компонент `tools-panel.tsx` (`<h2>Tools</h2>`,
      `<ul>`, порядок AGW/Pi/oss, подстроки Kev gate и gitleaks/fio через
      имеющиеся данные, пустой слот Retry/Skip); `GateLanes` удалён;
      общая полоса NightScale на settled с подписью, ETA скрыта при
      вставшем/упавшем потоке.

## 4. Словарь и Problem spots

- [x] 4.1 Красный тест `model/error-words.test.ts`: каждый код allowlist
      (замороженная копия — набор из core не экспортируется), текст
      `agw-auth` про отозванный доступ, запасной текст неизвестного кода.
- [x] 4.2 Код `model/error-words.ts` (`{what, why, fix, scope}`),
      `model/spot-groups.ts` (группы по паре поток+код, setup first);
      `problem-spots.tsx` рендерит группы с `<details>` файлов;
      верхняя группа уходит в итог шапки (`primaryError`).

## 5. Дерево, инспектор, живая область

- [x] 5.1 Красные тесты: `tree-labels.test.ts` (`!` couldn't check),
      `file-tree.test.ts` (streams/errorCode на узле),
      `tool-chips.test.ts`, `tool-chips.test.tsx` (порядок, via oss,
      приглушённые невыбранные), `tree-visible.test.ts` (Failed tool),
      `tree-toolbar.test.tsx` (пикер инструмента),
      `file-inspector.test.tsx` (чипы + What it means).
- [x] 5.2 Код: чипы в строке файла и шапке инспектора, легенда, фильтр
      Failed tool с пикером, What it means; единая `role=status` с дедупом
      `stream:state`; `tabular-nums`, без `transition: all`, штриховка
      вместо серого < 3:1.

## 6. Проверки

- [x] 6.1 Точечные `vitest run` по каждому шагу; в конце — полная
      проверка из восьми команд (команды и коды в отчёте).

## 7. Исправления review (Hide/Esc, очередь, однозначность, дерево)

- [x] 7.1 Красные тесты: Hide после автозагрузки не возвращает контекст
      (`finding-card.test.tsx`), Escape держит скрытым (`file-inspector.test.tsx`),
      закрытая карточка не шлёт запрос из очереди (`use-finding-context.test.tsx`),
      три кандидата на двух строках скрывают значение (`context-window.test.ts`),
      файл за первыми 200 детьми виден (`use-tree-state.test.ts`), файл
      позднего каталога раскрывается и фокус переживает обновление
      (`tree-pane.test.tsx`).
- [x] 7.2 Код: автозагрузка один раз на раскрытие (`context-part.tsx`),
      проверка актуальности перед стартом из очереди (`use-finding-context.ts`),
      подсчёт всех кандидатов спана (`context-window.ts`), подъём лимитов
      `shown` при раскрытии предков (`use-tree-state.ts`, `use-tree-expand.ts`),
      `done` только по видимому пути и фокус только на смене выбора
      (`tree-hooks.ts`, `tree-selected-sync.ts`).
- [x] 7.3 Спека: ADDED-требование «Контекст находки: ручное скрытие
      и однозначное значение» со сценариями Hide, Escape и трёх кандидатов.
