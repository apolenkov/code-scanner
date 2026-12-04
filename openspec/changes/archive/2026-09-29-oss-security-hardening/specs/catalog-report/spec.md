## ADDED Requirements

### Requirement: Токен-режим serve

`code-scanner serve` MUST по умолчанию требовать токен так же, как `ui`:
случайный на запуск либо `CODESCAN_UI_TOKEN`; вход по `GET /?token=<T>`
выдаёт сессионный cookie, без токена и cookie сервер MUST отвечать 403.
Флаг `--no-auth` MUST отключать проверку. Сгенерированный токен печатается
в URL; токен из окружения не печатается.

#### Scenario: запрос без токена отклонён

- GIVEN `serve` запущен с токеном
- WHEN GET /findings.json без токена и cookie
- THEN 403 без содержимого отчёта.

#### Scenario: вход по токену открывает отчёт

- GIVEN `serve` запущен с токеном
- WHEN GET /?token=<T>, затем GET /findings.json с выданным cookie
- THEN первый ответ 303 с cookie, второй 200.

### Requirement: Безопасное встраивание JSON в index.html

Встроенный в `index.html` JSON MUST экранировать каждый `<` как `<`,
а также U+2028 и U+2029, чтобы путь или фрагмент вроде `<!--<script>` не
ломал разбор страницы; смысл JSON при этом не меняется.

#### Scenario: путь с `<!--<script>`

- GIVEN отслеживаемый файл `a<!--<script>b.cfg` с находкой
- WHEN формируется `index.html`
- THEN внутри скрипта нет символа `<`, а данные читаются с исходным путём.
