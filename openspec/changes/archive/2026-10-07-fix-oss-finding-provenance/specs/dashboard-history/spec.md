## ADDED Requirements

### Requirement: Независимая attribution находок OSS-инструментов

Чистый recheck одного OSS subset MUST NOT скрывать находки соседнего инструмента на том же SHA. Scan-run находки с NULL stream_key MUST supersede только при полном oss recheck либо при однозначной engine attribution своему subset. Неоднозначные смешанные или неизвестные attribution MUST сохраняться до полного recheck.

#### Scenario: Дозапуск соседнего инструмента

- GIVEN первоначальный gitleaks нашёл credential на SHA
- WHEN fio успешно проверил тот же SHA без находок
- THEN gitleaks finding остаётся в consolidated view и файл остаётся flagged.

#### Scenario: Повторная проверка собственного инструмента

- GIVEN находка однозначно принадлежит fio
- WHEN fio успешно повторно проверил тот же SHA без находок
- THEN прежняя fio finding superseded; соседние attribution сохраняются.
