## ADDED Requirements

### Requirement: Обязательные монотонные часы прогона

Потребители `runScan` MUST передавать обязательный порт
`ScanDeps.monotonicNow`, возвращающий монотонное время в миллисекундах.
Прикладной слой MUST измерять метрики `ScanOutcome.timings`
(`totalWallMs`, `layaCallMs`, `piCallMs`) только через этот порт,
без обращения к платформенным часам. Корень приложения CLI MUST передавать
`() => performance.now()`. Часы календарного времени `ScanDeps.now` MUST
оставаться отдельной зависимостью для дедлайнов и `ScanOutcome.durationMs`.

#### Scenario: контролируемые длительности прогона

- GIVEN конфигурация из `scan-timings.test.ts`: один файл, только потоки
  `laya` и `pi`, по одному вызову каждого тестового детектора; часы начинаются
  с нуля и добавляют 10 мс при каждом чтении
- WHEN `runScan` выполняет прогон одного файла
- THEN `timings.totalWallMs` равен 50 мс, `layaCallMs` и `piCallMs` равны 10 мс каждый.

#### Scenario: неполная сборка зависимостей отклоняется

- GIVEN потребитель TypeScript создаёт `ScanDeps` без `monotonicNow`
- WHEN выполняется проверка типов
- THEN отсутствие обязательного порта даёт ошибку компиляции.
