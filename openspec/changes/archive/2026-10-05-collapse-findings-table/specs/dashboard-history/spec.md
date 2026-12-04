# Spec: dashboard-history

## ADDED Requirements

### Requirement: Каталог находок свёрнут по умолчанию

Таблица находок на странице скана MUST находиться в блоке `<details>` с
заголовком «All findings (table)», закрытом по умолчанию. Блок MUST быть
открыт, когда в адресе заданы `kind`, `detector`, `severity`, `verdict`,
`q`, `file` либо `group` или `sort` отличны от значений по умолчанию.
Содержимое таблицы и её управление MUST NOT меняться.

#### Scenario: страница без фильтров

- GIVEN адрес страницы скана без параметров фильтра
- WHEN страница открыта
- THEN блок «All findings (table)» закрыт, дерево файлов и «проблемные места» видны

#### Scenario: ссылка с фильтром

- GIVEN адрес содержит `severity=high`
- WHEN страница открыта
- THEN блок «All findings (table)» открыт и показывает отфильтрованную таблицу
