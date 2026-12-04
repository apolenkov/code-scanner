# Proposal: dashboard-run-honesty

## Why

Владелец смотрит на завершённый скан и спрашивает: «что значит complete,
если там всё зависло?» Статус скана приходит с сервера как `completed`,
даже когда поток не проверил ни одного файла; `GateLanes` читает состояние
потока из статуса скана (законченный oss 26/26 показывается «running»);
поток без единой записи в `streamActivity` никогда не помечается
«нет движения»; крестик `✕` означает то находку, то непроверенный файл;
причина ошибки видна только кодом. Поставка P1 — только клиент
(`apps/dashboard`, `apps/viewer`), сервер не трогается: честный итог
считается из `status` + `coverage` + `counts`, которых уже хватает в
`ApiScanDetail`. Список истории (`ApiScanSummary`) покрытия не несёт —
его бейдж остаётся сырым до серверного итога (P2).

## What Changes

- **Честный итог**: одна функция `model/run-outcome.ts` (Completed /
  Completed with errors / Nothing was checked / Stopped / Failed, плюс
  Running строкой-предложением вместо процента) — в шапке скана, в панели
  и в бейдже деталей. История не трогается.
- **Панель Tools вместо GateLanes**: `<h2>Tools</h2>`, `<ul>`, фиксированный
  порядок AGW, Pi, oss; состояние потока — из счётчиков, а не из статуса
  скана; полоса и «settled / checked» по потоку; «last result HH:MM» /
  «no result for N min»; причина ошибки словами из словаря; пустой слот
  под будущие Retry/Skip (кнопок нет, пока их не отдаёт сервер); подстроки
  gitleaks / fio names и Kev gate — только из имеющихся данных, без
  выдуманного прогресса.
- **Общая полоса**: `settled` — минимум по потокам
  `(checked + skipped + errors) / total` с clamp; подпись
  «settled S of T · checked by all C (unique files)»; ETA скрывается,
  когда инструмент встал или упал.
- **Словарь ошибок** `model/error-words.ts` (`{what, why, fix, scope}` на
  каждый код из `SAFE_DIAGNOSTIC_CODES`, неизвестный код — безопасный
  запасной текст; `agw-auth` — про отозванный доступ, не про «missing key»);
  Problem spots группируются по паре (поток, код).
- **Stalled чинится**: поток без записи `streamActivity` стареет от первого
  события `scan`-фазы либо от `scan.startedAt`; тишина дольше 120 с даёт
  `stalled` (включая «Pi ни разу не двигался»).
- **Глифы и чипы**: `!` — «инструмент не смог проверить файл», `✕` —
  только упавший поток/скан; сворачиваемая легенда; в строке каждого файла
  и в шапке инспектора — чипы AGW · Pi · gitleaks · FIO
  (gitleaks/FIO честно читают состояние oss с пометкой «via oss»);
  фильтр «Failed tool» с выбором инструмента; пояснение «What it means»
  в инспекторе.
- **Одна живая область**: смена состояния инструмента и итог объявляются
  один раз (дедуп по `stream:state`); без `transition: all`,
  `tabular-nums`, `motion-safe`; штриховка вместо серого < 3:1.

## Capabilities

### Modified Capabilities

- `dashboard-history`: секции «Problem spots» и «Tree» — группы по паре
  (поток, код), фильтр Failed tool, легенда, чипы инструментов;
  лента скана — панель Tools, settled-полоса, скрытие ETA;
  правило «нет движения» — базовая метка `sinceAt` для молчавших потоков.

### New Capabilities

- `dashboard-history`: честный итог скана на клиенте.
- `dashboard-history`: панель Tools с состояниями из счётчиков.
- `dashboard-history`: словарь plain-word причин ошибок.
- `dashboard-history`: глифы `!`/`✕`, чипы инструментов, фильтр Failed tool.
