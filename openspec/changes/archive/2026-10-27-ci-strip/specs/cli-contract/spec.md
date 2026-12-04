# Spec: cli-contract

## REMOVED Requirements

### Requirement: Релизный архив CLI из тега

**Причина**: задания CI `build` и `release` удалены по решению владельца от
27.10.2026 (TASK-727); выпуск релиза перенесён в локальную команду, а
проверка тега выполняется в `tools/release-tarball.ts` на `HEAD`.
**Миграция**: заменено требованием «Локальная сборка релизного архива CLI».

## ADDED Requirements

### Requirement: Локальная сборка релизного архива CLI

Релизный архив SHALL собираться локально командой
`node tools/release-tarball.ts` после `pnpm build`; GitLab CI в репозитории
SHALL NOT запускать сборок и публиковать артефакты релиза. Архив
`dist/release/code-scanner-X.Y.Z.tgz` SHALL быть самодостаточным: каталог
`code-scanner-X.Y.Z/` с `bin/code-scanner`, файлом `VERSION`, собранным CLI,
ресурсами `dashboard` и `viewer`, профилем Pi и только продуктивными
зависимостями; запуск требует только Node, `git` и `gitleaks` в PATH. Версия в
корневом `package.json`, в `apps/cli/package.json` и `CLI_VERSION` SHALL
совпадать, иначе сборка SHALL завершаться ненулевым кодом с сообщением о
расхождении; если на коммите стоит тег, он SHALL совпадать с `v<version>`.
Контрольная сумма SHALL записываться в `code-scanner-X.Y.Z.tgz.sha256` и
проверяться до распаковки. В архив SHALL NOT попадать `.env*`, `*.db`,
`code-scanner-report-*`, `.git`, `.worktrees` и dev-зависимости. Проверка
`node tools/release-tarball.ts verify <архив>` SHALL завершаться ненулевым
кодом при запрещённых путях и запускать распакованный архив во временном
каталоге вне репозитория: `--version` SHALL печатать версию из `VERSION`, а
скан синтетического репозитория SHALL находить одну находку.

#### Scenario: Сборка совпадает с версией

- **WHEN** на коммите `main` с версией `1.2.3`, помеченном тегом `v1.2.3`,
  выполнены `pnpm build` и `node tools/release-tarball.ts`
- **THEN** в `dist/release/` появляются `code-scanner-1.2.3.tgz` и
  `code-scanner-1.2.3.tgz.sha256`, а `bin/code-scanner --version` из
  распакованного архива печатает `1.2.3`

#### Scenario: Версии расходятся

- **WHEN** версия `apps/cli/package.json` не совпадает с версией корневого
  `package.json` или с `CLI_VERSION`
- **THEN** сборка завершается ненулевым кодом, сообщение называет оба
  значения, архив не собирается

#### Scenario: Тег на коммите не совпадает с версией

- **WHEN** `HEAD` помечен тегом `v1.2.4`, а версия во всех местах — `1.2.3`
- **THEN** сборка завершается ненулевым кодом, сообщение называет тег и
  ожидаемое `v1.2.3`

#### Scenario: Запуск из распакованного архива

- **WHEN** архив распакован в пустой каталог, в PATH есть `gitleaks`
- **THEN** `bin/code-scanner scan <репозиторий> --streams oss` работает без
  клона, `pnpm` и сборки и не падает на импорте модулей

#### Scenario: Запрещённый файл в архиве

- **WHEN** в собранный архив попал `.env`, `.git/` или файл `*.db`
- **THEN** `node tools/release-tarball.ts verify <архив>` завершается
  ненулевым кодом и перечисляет такие пути
