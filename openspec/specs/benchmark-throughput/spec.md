# benchmark-throughput Specification

## Purpose

Спецификация описывает допустимую concurrency локального измерения пропускной способности Pi.

## Requirements

### Requirement: Concurrency измерения пропускной способности

Throughput CLI MUST принимать concurrency только как положительное безопасное целое число. Неверное значение MUST отклоняться до создания корпуса, выполнения модельных запросов и записи измерений.

#### Scenario: нулевая или нечисловая concurrency

- GIVEN передано --conc 0 либо --conc abc
- WHEN запускается throughput CLI
- THEN ненулевой код выхода; каталог корпуса и измерения не созданы.
