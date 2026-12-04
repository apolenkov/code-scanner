## Зачем

После снятия сервиса Kev 09.10 строка «Kev gate is not running» в форме New scan выглядит как поломка. Гейт необязателен: без него каждый файл идёт в Pi, это штатный режим.

## Что меняется

Формулировка строки гейта под потоком pi: для `down` — «Optional Kev gate is not reachable — every file goes to Pi (slower)», для `off` — «Optional Kev gate is off: \<reason\>». Поведение и состояния гейта не меняются.
