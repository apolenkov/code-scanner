# Задачи дельты 2026-10-05-dashboard-found-value

## 1. Дельта OpenSpec

- [x] 1.1 Каталог `openspec/changes/2026-10-05-dashboard-found-value/`:
      `proposal.md`, `tasks.md`, `specs/dashboard-history/spec.md` с MODIFIED
      блоком «Карточка контекста строки на клиенте» (весь текущий блок
      скопирован без потерь + значение в Found, правило однозначности,
      автоподгрузка low/medium, запреты) и ADDED про историю и дерево.
      Русская проза. Проверка `pnpm spec:check`.

## 2. Значение в строке Found

- [ ] 2.1 Красный тест `model/context-window.test.ts`: извлечение значения
      по уникальному окну маски, `null` при двух совпадениях и при отсутствии
      совпадения, учёт границ строк у многострочного span, code points.
- [ ] 2.2 Код `extractFoundValue` в `model/context-window.ts` (переиспользует
      `findMaskWindow`, без новой зависимости).
- [ ] 2.3 Красные тесты `components/inspector/finding-card.test.tsx`: после
      загрузки уникальное значение показывается в Found с пометкой
      «read from your repository, not stored»; при двух совпадениях остаётся
      маска с «exact value not isolated — see the highlighted line»;
      при сворачивании значение исчезает из DOM; короткие значения скрыты.
- [ ] 2.4 Код `finding-card.tsx`: Found читает данные контекста из памяти
      компонента, сброс при сворачивании/смене файла/находки, без
      localStorage/URL/логов.

## 3. Автоподгрузка контекста

- [ ] 3.1 Красные тесты: low/medium при раскрытии грузятся без клика, если
      `health.context === true` и вид не `credential-secret`; high без
      подтверждения не грузится; закрытая карточка запросов не делает (S5);
      повторное раскрытие не перезапрашивает загруженное в сессии файла.
- [ ] 3.2 Код: автозагрузка в `context-part.tsx`/`finding-card.tsx` +
      клиентская очередь «один запрос за раз» и сессионный кэш в памяти
      компонента; `422 context-refused` показывается как сейчас.

## 4. Различимые строки истории

- [ ] 4.1 Красные тесты `components/scan-list.test.tsx` и
      `views/history-view.test.tsx`: время старта HH:MM:SS и короткий коммит
      рядом с именем; «#N по порядку» при одинаковой цели.
- [ ] 4.2 Код `model/format.ts` (время с секундами) + `scan-list.tsx` /
      `history-view.tsx` (коммит + нумерация).

## 5. Дерево раскрывает выбранный файл

- [ ] 5.1 Красный тест `components/tree/tree-pane.test.tsx`: файл в закрытой
      папке `data/…` по ссылке становится видимым, предки раскрыты один раз,
      строка имеет `aria-selected` и видимую рамку/фон, прокручена в область.
- [ ] 5.2 Код `hooks/use-tree-state.ts` (раскрытие предков один раз без
      затирания выбора) + `components/tree/tree-body.tsx`/`tree-row.tsx`
      (прокрутка и видимая отметка выбранного).

## 6. Проверки

- [ ] 6.1 Корневые `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm lang:check`, `pnpm build`,
      `pnpm test` — все зелёные, команды и коды выхода в отчёте.
