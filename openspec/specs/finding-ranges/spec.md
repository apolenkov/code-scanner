# finding-ranges Specification

## Purpose

Спека описывает объединение пересекающихся диапазонов строк находок при слиянии без расширения на аргументы функции.

## Requirements

### Requirement: Aggregate overlapping line ranges

Fusion SHALL accumulate the minimum starting line and maximum ending line without expanding a cluster into function arguments. A file-level cluster SHALL still omit its span.

#### Scenario: Nested ranges in any order

- **WHEN** an outer range contains multiple shorter reports of the same kind
- **THEN** the merged span retains both outer bounds regardless of detector order
