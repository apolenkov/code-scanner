# Задачи

- [x] Типы метки и детерминированный генератор случайных чисел (`recall-types.ts`, `recall-rng.ts`).
- [x] Банк дескрипторов без литералов, похожих на секреты (`recall-bank.fixture.ts`); белый список кириллицы в `tools/lang-check.mjs` только для этого файла.
- [x] Генератор корпуса: файлы в `repo/`, метки и манифест рядом (`recall-corpus.ts`).
- [x] Тесты корпуса: детерминизм, спан каждой метки содержит заложенное значение, уникальность SHA, метки вне `repo/`, проверки синтетичности (`recall-corpus.test.ts`).
- [x] Матчер и метрики (`recall-match.ts`, `recall-metrics.ts`, `recall-report.ts`) с тестами на ручных находках.
- [x] Офлайн-гейт `oss`: `recall-oss.test.ts`, `oss-baseline.json`, калибровка `expectedBy`, раздел в `docs/architecture.md` и строка в `README.md`.
- [x] Живой замер Pi: `recall-live.test.ts` (пропуск без `LIVE=1` и `LLM_API_KEY`), `recall-live-report.ts`, скрипт `recall:live`, шаблон `docs/evidence/recall-pi.md`. Сами живые прогоны и числа в evidence вносит владелец.
- [x] Калибровка: двоичный файл с ключом AWS — позитив с пустым `expectedBy` (`knownGap` в банке): gitleaks `dir` и `git` пропускают бинарные файлы, проверено настоящим бинарём. Остальные расхождения `expectedBy` с фактом отсутствуют; ожидаемые ложные срабатывания (русское отрицание маркера и шесть `person-name` на хард-негативах) записаны в `oss-baseline.json`.
