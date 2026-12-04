# Proposal: dashboard-run-form

## Why

Владелец запускает скан из дашборда и упирается в нечестную форму:
недоступный AGW отмечен по умолчанию, красный текст прошлого POST висит
до следующего клика, кнопка Start обещает запуск всех потоков, хотя часть
недоступна, а неверный ключ AGW preflight не ловит. История при этом
показывает зелёный «completed» у скана с упавшим потоком, иконки файлов
не различают gitleaks и FIO, а общая полоса считает группы вместо файлов.
Поставка P2 — форма с проверкой до старта плюс минимальные серверные
правки без новой схемы БД: проверка доступности, честные итоги везде,
отдельные состояния gitleaks/FIO по файлам и файловый знаменатель.

Готовые потоки: `agw` (AGW service, corporate anonymization API),
`pi` (корпоративный gateway, модель через `pi`), `oss` (gitleaks + FIO,
локально). Данные наружу: выбранные `agw` и `pi` получают содержимое
файлов; `oss` никуда не отправляет; пользовательские детекторы в дашборд
не приходят (`ui` без `--config`). Проверка `?check=1` не отправляет
содержимое файлов: только `runPreflight` (исполняемые пробы, env-имена,
неавторизованный `/health`, git) с именами переменных и origin в причине.

## What Changes

- **Проверка до старта**: `GET /api/streams?check=1[&target=<abs>]`
  под общим guard заполняет `preflight`/`toolPreflight` через
  `runPreflight` на каждый поток параллельно, кэш 30 с, таймаут
  в «could not check» с доступным выбором; причина без префикса
  `preflight:`, без значений ключей, URL целиком и путей вне
  `piProfileDir`. Без `check=1` — старый статический ответ.
- **Честная форма**: недоступные выключены с причиной по потоку и не
  отмечены по умолчанию; пресет «Local only (oss)» и «oss + Pi»;
  `Re-check`; «Checking tools…» с `aria-busy`; красный текст очищается
  при любом изменении и новом запросе; ошибка старта — список
  `details.issues` по потокам плюс «Checks run again on Start» с фокусом;
  Start не врёт: все выбранные недоступны — кнопка объясняет и не
  отправляет (отправляется только runnable); часть недоступна —
  «will run without: …»; AGW при заданных ключах — нейтрально
  «credentials are checked when the scan starts», неверный ключ после
  старта объясняется словарём `agw-auth`; AGW не пингуется платно.
- **Память формы**: последний выбор потоков в localStorage (всё
  в try/catch, работает без него), по умолчанию — он, иначе только
  доступные; после скана с `agw-auth` на всех файлах — предупреждение
  «AGW failed to sign in in your last scan», AGW по умолчанию выключен;
  URL `streams=agw` при недоступности — «deselected: unavailable».
- **`details.issues`**: `preflight-failed` несёт `issues: report.issues`,
  каждая issue уходит в `options.warn`; форма рисует список по потокам.
- **`files` в `ProgressDto`**: файловый знаменатель
  (сумма путей групп + read-скипы) через `ScanProgress`/`progress_json`/
  `ui-job`/`central-run-progress`/`ui-foreign-run`; клиентский тип, guard
  и строгий `contract-sync`; без `files` клиент ведёт себя как в P1.
- **Отдельные gitleaks/FIO по файлам**: `ApiFileRow.tools`
  (`{gitleaks?: state, fio?: state}`) из имеющихся `streams.oss` +
  `errorCode` + выбранных инструментов, без новой колонки БД; чипы файлов
  и шапка инспектора читают свои состояния, иначе честный «via oss»;
  панель Tools показывает отдельные счётчики по файлам, иначе «via oss».
- **Честная история**: `ApiScanSummary.coverage` (checked/skipped/errors
  на поток, как в деталях) из строк файлов; список использует ту же
  `resolveRunOutcome`, поэтому «▲ Completed with errors» и
  «✕ Nothing was checked» вместо зелёного «completed»; один источник
  правды, без дублирования логики.

## Capabilities

### New Capabilities

- `dashboard-history`: форма New scan с проверкой доступности до старта.
- `dashboard-history`: `GET /api/streams?check=1` с кэшем и безопасными причинами.
- `dashboard-history`: `details.issues` в `preflight-failed` и warn на каждую issue.
- `dashboard-history`: `files` в прогрессе как файловый знаменатель.
- `dashboard-history`: отдельные состояния gitleaks и FIO по файлам без миграции.
- `dashboard-history`: честный итог в списке истории из покрытия.

## Impact

- Клиент и сервер (`apps/cli/src/ui-*.ts`, `apps/dashboard/**`,
  `packages/core`, `packages/history`); новых зависимостей нет;
  схема БД не меняется (`progress_json` терпит новый ключ `files`,
  старые снимки читаются).
- Безопасность: новый ответ называет только имена переменных и origin;
  чек-лист «Инварианты безопасности» пройден, `SECURITY.md` и
  `docs/architecture.md` обновлены.

## Non-goals

- Автоблок потока, пороги stalled по потокам, ping AGW с авторизацией,
  Retry/Skip (только пустой слот), серверный `/planned`, живые
  подстроки gitleaks/FIO с собственным прогрессом (P3), миграции схемы.
