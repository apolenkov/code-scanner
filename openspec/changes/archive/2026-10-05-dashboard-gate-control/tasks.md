## 1. Ядро (`packages/core`)

- [x] 1.1 Тест: пропуск одного потока освобождает слоты — остальные
      потоки завершаются, у групп пропущенного потока нет done-ключа
- [x] 1.2 Тест: заглушка-детектор, падающий K раз: K<N → успех, K≥N →
      `errors`; паузы через внедрённые часы (`setTimer`)
- [x] 1.3 `ScanDeps.streamSkip`/`streamRetry`: пропуск до семафора,
      поточный сигнал в вызовах детекторов и пачках, пост-проходный повтор
      только ошибочных потоков со слиянием результатов
- [x] 1.4 Пропущенный поток никогда не повторяется; повтор не держит
      слоты допуска во время паузы

## 2. История (`packages/history`)

- [x] 2.1 Тест: миграция v9→v10, `reopenScan` сохраняет
      `stream_state_json` (в отличие от `progress_json`)
- [x] 2.2 Тест: строгий кодек `stream_state_json` (только ключи потоков)
- [x] 2.3 Схема v10, `ScanRecord.streamState`, ограждённая запись,
      пины версии (v10), переносимый `findings.db`

## 3. CLI/UI (`apps/cli/src`)

- [x] 3.1 Тест: `CODE_SCANNER_RETRY_ATTEMPTS` — умолчание 2, `0`
      выключает, максимум 5, мусор → умолчание + одно предупреждение;
      читает composition root, не application-слой
- [x] 3.2 Тест: skip → `skipped`; обычный resume не запускает
      пропущенный поток (полный отпечаток без rebase, минус skipped из
      resume-карты, флаг живёт)
- [x] 3.3 Тест: retry/finish-skipped на `completed` скане с ошибками
      прогоняют только хвосты (`groups_done` растут только ключами потока)
- [x] 3.4 Тест: 409/404/422 пути, чужой Origin → 403, `gates` в detail
      и progress
- [x] 3.5 Интеграция: `createUiServer` + RunManager со стаб-детекторами
      (маршруты, resume, retry, finish-skipped, SSE)
- [x] 3.6 Маршруты `skip`/`retry`/`finish-skipped`, `SCAN_SUBROUTES`,
      код `stream-not-skippable`, тихий прогресс добивки (счётчики остальных
      потоков не обнуляются)

## 4. Документы

- [x] 4.1 ADR `0017-gate-control.md` + строка в `docs/adr/README.md`
- [x] 4.2 `docs/architecture.md` (схема v10, чек-лист) и `SECURITY.md`
- [x] 4.3 Дельта OpenSpec (этот каталог): ADDED + MODIFIED с сценариями
