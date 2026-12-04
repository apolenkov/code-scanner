## Причина

Classifier не получает отмену по deadline, а отбор not-selected меняет clean verdict первого этапа на skipped.

## Изменение

Передавать комбинированный run signal и не трактовать not-selected как технический пропуск. Файловый verdict и признак выбора Pi остаются самостоятельными.
