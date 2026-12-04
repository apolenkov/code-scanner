## MODIFIED Requirements

### Requirement: Живой замер полноты Pi

Тест `packages/e2e/src/recall/recall-live.test.ts` SHALL пропускаться, пока не заданы `LIVE=1` и `LIVE_PI_PROVIDER_ID`, `LIVE_PI_API_KEY_ENV`, `LIVE_PI_MODEL_ID` и непустая переменная ключа, названная в `LIVE_PI_API_KEY_ENV`, и SHALL NOT входить в обычный `pnpm test` с реальным вызовом Pi. При включении он SHALL записать корпус во временный каталог с `git init` и коммитом, затем вызвать СОБРАННЫЙ CLI дважды: `scan <repo> --streams pi` и `scan <repo> --streams oss,pi`, оба с `--no-fail` и `--out` во временный каталог; окружение дочернего процесса SHALL быть ограничено списком разрешённых переменных (без адреса классификатора). Отчёт CLI SHALL сопоставляться с метками правилом выше, а метрики по потоку (`oss`, `pi`, слияние) и виду вместе с контрактным recall по `expectedBy` SHALL печататься в stdout. Порогов полноты тест SHALL NOT проверять, потому что Pi стохастичен; падением SHALL считаться только прогон, который не завершился (`exitReason` не `completed`) или в котором Pi не проверил ни одного файла. Скрипт `recall:live` пакета `@codescan/e2e` SHALL собирать проект и запускать этот тест с `LIVE=1`. Результаты прогонов SHALL фиксироваться вручную в `docs/evidence/recall-pi.md` с версией модели, датой и числом прогонов.

#### Scenario: Пропуск без условий живого прогона

- **WHEN** `LIVE` не равен `1` либо не заданы `LIVE_PI_*` или переменная ключа
- **THEN** оба теста набора пропущены, CLI не запускается и сеть не используется

#### Scenario: Два прогона одного корпуса

- **WHEN** заданы `LIVE=1`, `LIVE_PI_*` и переменная ключа
- **THEN** выполняются `--streams pi` и `--streams oss,pi`, а в stdout печатаются таблицы метрик и контрактный recall по каждому потоку

#### Scenario: Незавершённый прогон

- **WHEN** отчёт CLI имеет `exitReason`, отличный от `completed`, или `piCoverage.checked` равен 0
- **THEN** тест падает, потому что замер не состоялся

#### Scenario: Низкий recall Pi

- **WHEN** recall Pi по какому-либо виду ниже ожидаемого
- **THEN** тест не падает: число фиксируется в `docs/evidence/recall-pi.md`
