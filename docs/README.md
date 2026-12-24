# Документация Code Scanner

Работа со сканером:

- [checks.md](guides/checks.md): потоки проверок и кэш `pi`.
- [usage.md](guides/usage.md): требования, запуск, демо, коды выхода, флаги.
- [security.md](security/security.md): отчет, дашборд, недоверенный конфиг и `.env`.
- [demo.md](guides/demo.md): проверка демо-отчета.
- [add-detector.md](guides/add-detector.md): как добавить еще один детектор.
- [archive-check-limits.md](security/archive-check-limits.md): что проверяется в бинарных файлах и архивах.
- [security-file-boundaries.md](security/security-file-boundaries.md), [security-dashboard.md](security/security-dashboard.md), [security-finding-access.md](security/security-finding-access.md): подробности политики из SECURITY.md.
- [baseline.md](guides/baseline.md): базовая линия находок для CI.
- [open-questions.md](open-questions.md): нерешенное и неизмеренное.

Разработка:

- [architecture.md](architecture/architecture.md): назначение, термины, потоки, отчет и история.
- [architecture-diagrams.md](architecture/architecture-diagrams.md): схемы по уровням.
- [layers-and-extension.md](architecture/layers-and-extension.md): слои, порт детектора, точки расширения.
- [dashboard-scan-management.md](architecture/dashboard-scan-management.md): управление сканами из дашборда.
- [file-handling.md](architecture/file-handling.md): пропуски, архивы и кэш.
- [security-invariants.md](security/security-invariants.md): чек-лист инвариантов безопасности.
- [recall-measurements.md](development/recall-measurements.md): замеры полноты.
- [development.md](development/development.md): проверки и карта документов.
- [release.md](release/release.md): сборка и проверка релизного архива.
- [scale-smoke.md](development/scale-smoke.md): нагрузочный замер локальных проверок.
- [adr/README.md](adr/README.md): решения (ADR).
- [evidence/README.md](evidence/README.md): сводки замеров.
- [how-it-was-built.md](how-it-was-built.md): как делается проект.

В корне репозитория: [ONBOARDING.md](../ONBOARDING.md) (установка, демо,
новые детекторы), [CONTRIBUTING.md](../CONTRIBUTING.md) (гейты, правила кода,
процесс), [SECURITY.md](../SECURITY.md) (отчеты и политика раскрытия).
