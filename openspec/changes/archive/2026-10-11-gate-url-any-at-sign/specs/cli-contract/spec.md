## MODIFIED Requirements

### Requirement: Адрес гейта без userinfo, query и fragment

Адрес гейта-классификатора MUST NOT содержать userinfo (любой `@` в authority, в том числе пустой `user@`), query и fragment: адрес сохраняется в запросе скана и в переносимом `findings.db` дословно. Такой адрес MUST отклоняться при приёме: `--pi-gate-url` и ключ `piGate.url` доверенного конфига — exit 2, предварительная проверка — ошибка (exit 2); адрес из `CODE_SCANNER_PI_GATE_URL` MUST выключать гейт предупреждением. Сообщение MUST NOT содержать значения адреса. Допустимый адрес MUST приниматься без нормализации, чтобы идентичность прогона не менялась.

#### Scenario: адрес с учётными данными или query отклонён

- GIVEN `code-scanner scan . --streams pi --pi-gate-url http://user:pass@127.0.0.1:8009/v1?token=T`
- WHEN разбор аргументов
- THEN exit 2 с сообщением «must not carry userinfo, query or fragment» без значения адреса; то же для `piGate.url` в `--config`

#### Scenario: допустимый адрес не меняется

- GIVEN `--pi-gate-url http://127.0.0.1:8009/v1`
- WHEN запрос скана записывается в историю
- THEN адрес записан дословно, `configHash` прежний
