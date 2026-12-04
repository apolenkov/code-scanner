## Причина

Чистый дозапуск одного OSS-инструмента скрывает scan-run находки другого: NULL stream_key сопоставлялся только по общему detector_id oss.

## Изменение

Для subset recheck сопоставлять NULL provenance только с находкой, чьи engine attribution целиком принадлежат этому subset. Полный oss проверяет оба инструмента как прежде; неоднозначная attribution сохраняется до полного recheck.
