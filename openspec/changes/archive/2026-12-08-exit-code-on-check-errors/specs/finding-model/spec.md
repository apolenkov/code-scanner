## ADDED Requirements

### Requirement: Ошибка чтения в покрытии потоков

Потребитель `summary.json` от CLI `scan` MUST видеть файл, который не удалось
прочитать (нет прав, ошибка ввода-вывода), в `coverage.<поток>.errors` каждого
включённого потока, а не в `skipped`. Пропуски по правилам (`size`,
`binary`, `encoding`, `missing`, `symlink`, `submodule`, `untracked`) и счётчики
путей `pi` (`piCoverage`) не меняются.

#### Scenario: нечитаемый файл

- GIVEN один отслеживаемый файл нельзя прочитать из-за прав, второй пропущен
  как символическая ссылка
- WHEN формируется `summary.json`
- THEN у потока `errors` равно 1 и `skipped` равно 1.
