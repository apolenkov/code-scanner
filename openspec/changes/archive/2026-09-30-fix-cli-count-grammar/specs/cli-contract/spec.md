## ADDED Requirements

### Requirement: Грамматическая форма итоговой строки скана

Итоговая строка `scan <status>: …` MUST использовать «finding» и «file» при
числе 1 и «findings» и «files» при числе 0 или больше 1.

#### Scenario: Одна находка в одном файле

- GIVEN скан завершён с одной находкой в одном файле
- WHEN CLI печатает итоговую строку
- THEN строка начинается с «scan completed: 1 finding in 1 file».
