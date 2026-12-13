# Документация Code Scanner

Работа со сканером:

- [checks.md](checks.md): потоки проверок и кэш `pi`.
- [usage.md](usage.md): требования, запуск, демо, коды выхода, флаги.
- [security.md](security.md): отчет, дашборд, недоверенный конфиг и `.env`.
- [demo.md](demo.md): демо и проверка демо-отчета.
- [add-detector.md](add-detector.md): как добавить еще один детектор.
- [archive-check-limits.md](archive-check-limits.md): что проверяется в бинарных файлах и архивах.
- [security-file-boundaries.md](security-file-boundaries.md), [security-dashboard.md](security-dashboard.md), [security-finding-access.md](security-finding-access.md): подробности политики из SECURITY.md.
- [baseline.md](baseline.md): базовая линия находок для CI.
- [open-questions.md](open-questions.md): нерешенное и неизмеренное.

Разработка:

- [architecture.md](architecture.md): назначение, термины, потоки, отчет и история.
- [architecture-diagrams.md](architecture-diagrams.md): схемы по уровням.
- [layers-and-extension.md](layers-and-extension.md): слои, порт детектора, точки расширения.
- [dashboard-scan-management.md](dashboard-scan-management.md): управление сканами из дашборда.
- [file-handling.md](file-handling.md): пропуски, архивы и кэш.
- [security-invariants.md](security-invariants.md): чек-лист инвариантов безопасности.
- [recall-measurements.md](recall-measurements.md): замеры полноты.
- [development.md](development.md): проверки и карта документов.
- [release.md](release.md): сборка и проверка релизного архива.
- [scale-smoke.md](scale-smoke.md): нагрузочный замер локальных проверок.
- [adr/README.md](adr/README.md): решения (ADR).
- [evidence/README.md](evidence/README.md): сводки замеров.
- [how-it-was-built.md](how-it-was-built.md): как делается проект.

В корне репозитория: [ONBOARDING.md](../ONBOARDING.md) (установка, демо,
новые детекторы), [CONTRIBUTING.md](../CONTRIBUTING.md) (гейты, правила кода,
процесс), [SECURITY.md](../SECURITY.md) (отчеты и политика раскрытия).
