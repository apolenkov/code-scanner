# benchmark-evidence Specification

## Purpose

Спецификация описывает достоверность приёмки и счётчиков локального benchmark гейта Pi.

## Requirements

### Requirement: Достоверность измерений

Приёмка benchmark MUST требовать проверку всех eligible файлов эталонного Pi-прогона и всех selected файлов прогона с гейтом. Пустой либо неполный reference MUST NOT давать успешную приёмку. Счётчик gateCalls MUST учитывать каждую HTTP-попытку, включая ошибочные запросы и повторные попытки.

#### Scenario: эталон завершился ошибками

- GIVEN reference checked меньше eligible, гейт отфильтровал более 30 процентов файлов
- WHEN собирается запись измерения
- THEN barTaken=false; два неуспешных gate запроса дают gateCalls=2.
