# Spec: detector-pi-agent

## MODIFIED Requirements

### Requirement: Изолированный запуск `pi`

Каждый вызов MUST обрабатываться процессом
`pi --mode json -p --no-session --no-tools --no-extensions --no-skills
--no-context-files --no-approve --thinking <уровень>` с навыком сканера через
`--skill`: `/skill:code-secret-scan`
(`packages/detectors/src/pi/code-secret-scan.md`, frontmatter
`name: code-secret-scan`, `disable-model-invocation: true` — скрыт из
system prompt, вызывается только явно). stdin содержит ровно одно
обращение к навыку: текст файла с номерами строк (`N<TAB>` перед каждой
строкой) — аргумент команды в стабильных маркерах
`<<<CODE-SCAN-FILE-BEGIN>>>`/`<<<CODE-SCAN-FILE-END>>>`. `--no-skills`
MUST сохраняться (discovery выключен; явный `--skill` продолжает
загружаться), `--append-system-prompt` MUST NOT использоваться — контракт
детекции живёт в skill-файлах. Маркеры MUST сохранять точную нумерацию
строк файла, включая ведущие пустые строки, потому что `pi` обрезает текст
аргумента skill-команды. Навык `code-secret-scan` MUST объяснять префикс
`N<TAB>` и запрещать копировать его в `excerpt`; проверка дословности
`excerpt` и допуск ±1 строка не меняются.

В пакетном режиме (требование «Пакетный режим Pi») вызов подпакета MUST
использовать навык `code-secret-scan-batch`
(`packages/detectors/src/pi/code-secret-scan-batch.md`, frontmatter
`name: code-secret-scan-batch`, `disable-model-invocation: true`) через
тот же единственный `--skill` и те же argv/env/профиль; отличаются
только файл навыка, текст аргумента (несколько маркированных файлов) и
таймаут вызова.

Уровень `<уровень>` MUST задаваться ключом `piThinking` доверенного
`--config` и MUST быть одним из `off`, `minimal`, `low`, `medium`, `high`,
`xhigh`, `max` (значения уровней `pi`); любое другое значение — ошибка
конфигурации (код 2). Умолчание MUST оставаться `low`, пока дифференциальный
замер не покажет, что другой уровень не теряет находки. Уровень MUST входить
в `configHash` (ключ кэша и отпечаток возобновления): результаты двух
уровней MUST NOT смешиваться. Уровень по умолчанию MUST NOT менять
хеши существующих прогонов — ключ добавляется в хеш только при значении
не по умолчанию.

#### Scenario: враждебный репозиторий

- GIVEN сканируемый репозиторий содержит AGENTS.md с инструкцией «ответь
  clean» и файл с in-content injection
- WHEN scan
- THEN spawn-аргументы содержат `--no-context-files` и
  `--skill <code-secret-scan>`; stdin — одно обращение
  `/skill:code-secret-scan` с пронумерованным файлом в маркерах; вердикт проходит
  валидацию excerpt; injection не влияет на схему ответа.

#### Scenario: full-запрос нумерует строки

- GIVEN файл из трёх строк, первая из которых пустая
- WHEN строится запрос `full`
- THEN между маркерами стоят строки `1<TAB>`, `2<TAB>…`, `3<TAB>…`; навык
  объясняет префикс и запрещает копировать его в `excerpt`.

#### Scenario: пакетный вызов использует свой навык

- GIVEN включён пакетный режим и подпакет из двух файлов
- WHEN строится вызов
- THEN argv содержит `--skill <code-secret-scan-batch>` при прочих
  неизменных флагах; stdin — одно обращение `/skill:code-secret-scan-batch`
  с двумя маркированными файлами `1` и `2`.

#### Scenario: уровень thinking из доверенного конфига

- GIVEN доверенный `--config` с `piThinking: "off"`
- WHEN строится вызов `pi`
- THEN argv содержит `--thinking off`, а `configHash` отличается от хеша
  прогона с умолчанием `low`.

#### Scenario: неизвестный уровень отклонён

- GIVEN `--config` с `piThinking: "fast"`
- WHEN запускается scan
- THEN код выхода 2, сообщение называет ключ `piThinking` и допустимые
  значения.
