# Spec: detector-custom

## ADDED Requirements

### Requirement: Детерминированная версия custom-детектора

`Detector.version` custom-потока MUST вычисляться из материала, ключи
которого упорядочены по UTF-16 code-unit (`compareStrings`/`sortedStrings`),
и MUST NOT зависеть от локали хоста, версии ICU или переменных `LC_*`. Один
и тот же конфиг MUST давать одну и ту же версию (и, следовательно, один и
тот же ключ кэша и resume-отпечаток) на любой машине.

#### Scenario: не-ASCII ключи конфигурации

- GIVEN http-конфиг с `headersEnv` `{"ä": "A_KEY", "z": "Z_KEY"}`
- WHEN вычисление `Detector.version`
- THEN порядок ключей — `z` перед `ä` (code-unit) и хеш не меняется при
  смене локали хоста.
