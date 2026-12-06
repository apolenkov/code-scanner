## MODIFIED Requirements

### Requirement: files в ProgressDto

`ProgressDto` MUST нести необязательное `files` — число файлов, на
которые считаются счётчики потоков (сумма путей групп + read-скипы).
Сервер MUST вести его через `ScanProgress`/`progress_json`/`ui/job`/
`central/run-progress`/`ui/foreign-run`; старые снимки без `files`
MUST читаться. Клиентский тип, guard и строгий `contract-sync.test.ts`
MUST быть синхронны. Нет `files` — клиент MUST вести себя как в P1
(знаменатель `total` с clamp).

#### Scenario: завершённый oss не стоит на нуле

- GIVEN скан на 25 группах и 26 файлах, `oss` проверил 26 файлов
- WHEN клиент считает settled с `files=26`
- THEN общая полоса показывает settled по файлам, а не 0% по группам.
