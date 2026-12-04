# Обрыв `pi-stop-length` не повторяется

## Why

Ревью MR !82 (повторы причин сбоя Pi): `stopReason` `length` означает, что
ответ упёрся в предел токенов. Тот же файл и тот же предел воспроизводят
обрыв, поэтому три попытки утраивают стоимость без шанса на другой исход
(замечание двух ревьюеров).

## What Changes

- `pi-stop-length` исключается из кодов, которые повторяются; бюджет
  `PI_VERDICT_MAX_ATTEMPTS` остаётся для `pi-verdict-invalid`,
  `pi-no-message`, `pi-stop-error`, `pi-stop-aborted`, `pi-stop-other`.
- Однократность `pi-timeout`, `pi-spawn-failed`, `pi-output-overflow`
  закрепляется сценарием и тестами.
- Комментарий к `PI_VERDICT_MAX_ATTEMPTS` обновляется: бюджет покрывает и
  коды причин сбоя. Версия детектора `pi@0.6.0` не меняется.
