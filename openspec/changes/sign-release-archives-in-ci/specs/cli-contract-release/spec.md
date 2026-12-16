# cli-contract-release Delta

## MODIFIED Requirements

### Requirement: Релизный архив собираться локально командой node

Версия в корневом `package.json`, в `apps/cli/package.json` и `CLI_VERSION` SHALL совпадать, иначе
сборка SHALL завершаться ненулевым кодом с сообщением о расхождении; Проверка `node
tools/release-archive/release-tarball.ts verify <архив>` SHALL завершаться ненулевым кодом при
запрещённых путях и запускать распакованный архив во временном каталоге вне репозитория:
`--version` SHALL печатать версию из `VERSION`, а скан синтетического репозитория SHALL находить
одну находку.

#### Scenario: Сборка совпадает с версией

- **WHEN** на коммите `main` с версией `1.2.3`, помеченном тегом `v1.2.3`,
  выполнены `pnpm build` и `node tools/release-archive/release-tarball.ts`
- **THEN** в `dist/release/` появляются `code-scanner-1.2.3.tgz` и
  `code-scanner-1.2.3.tgz.sha256`, а `bin/code-scanner --version` из
  распакованного архива печатает `1.2.3`

#### Scenario: Запуск из распакованного архива

- **WHEN** архив распакован в пустой каталог, в PATH есть `gitleaks`
- **THEN** `bin/code-scanner scan <репозиторий> --streams oss` работает без
  клона, `pnpm` и сборки и не падает на импорте модулей

### Requirement: Запуск требует только Node git и gitleaks

Релизный архив SHALL собираться локально командой `node tools/release-archive/release-tarball.ts`
после `pnpm build`; Единственный ассет релиза, который добавляет CI, — подпись, созданная по
требованию «Принцип и права workflow подписи релизов». Архив `dist/release/code-scanner-X.Y.Z.tgz`
SHALL быть самодостаточным: каталог `code-scanner-X.Y.Z/` с `bin/code-scanner`, файлом `VERSION`,
собранным CLI, ресурсами `dashboard` и `viewer`, профилем Pi и только продуктивными зависимостями;

#### Scenario: Версии расходятся

- **WHEN** версия `apps/cli/package.json` не совпадает с версией корневого
  `package.json` или с `CLI_VERSION`
- **THEN** сборка завершается ненулевым кодом, сообщение называет оба
  значения, архив не собирается

#### Scenario: Тег на коммите не совпадает с версией

- **WHEN** `HEAD` помечен тегом `v1.2.4`, а версия во всех местах — `1.2.3`
- **THEN** сборка завершается ненулевым кодом, сообщение называет тег и
  ожидаемое `v1.2.3`

### Requirement: Архив попадать env* _.db code-scanner-report-_ git worktrees

CI в репозитории SHALL NOT собирать релизный архив и SHALL NOT публиковать архив или файл
контрольной суммы. запуск требует только Node, `git` и `gitleaks` в PATH. если на коммите стоит
тег, он SHALL совпадать с `v<version>`. Контрольная сумма SHALL записываться в
`code-scanner-X.Y.Z.tgz.sha256` и проверяться до распаковки. В архив SHALL NOT попадать `.env*`,
`*.db`, `code-scanner-report-*`, `.git`, `.worktrees` и dev-зависимости.

#### Scenario: Запрещённый файл в архиве

- **WHEN** в собранный архив попал `.env`, `.git/` или файл `*.db`
- **THEN** `node tools/release-archive/release-tarball.ts verify <архив>` завершается
  ненулевым кодом и перечисляет такие пути

## ADDED Requirements

### Requirement: Принцип и права workflow подписи релизов

Новый релизный архив SHALL подписываться в GitHub Actions workflow
`.github/workflows/release-sign.yml` в режиме `keyless`, без интерактивного
входа выпускающего, личного долгоживущего ключа и секретов. Workflow SHALL
получать OIDC-токен GitHub Actions (`permissions: id-token: write`) и SHALL
иметь право загрузки ассета в релиз (`contents: write`).

Workflow SHALL запускаться после публикации GitHub-релиза (`release` типа
`published`) и вручную на теге релиза (`workflow_dispatch`).

#### Scenario: Ручной запуск на теге

- **WHEN** выпускающий повторно запускает `release-sign.yml` вручную с тегом
  релиза
- **THEN** workflow подписывает тот же архив и заменяет `bundle` только после
  успешной проверки, а прежний `bundle` не остаётся рядом с новым

### Requirement: Входные данные, архив и команда подписи релиза

Тег SHALL соответствовать шаблону `v<X.Y.Z>`, а имя архива SHALL быть
`code-scanner-X.Y.Z.tgz`. Workflow SHALL скачать из этого же релиза ровно
архив и файл `code-scanner-X.Y.Z.tgz.sha256` и SHALL проверить контрольную
сумму до подписи. Сборка архива, файла контрольной суммы и любых других
ассетов релиза в CI SHALL NOT выполняться.

Подпись SHALL создаваться командой `cosign sign-blob --yes --bundle
"$archive.sigstore.json" "$archive"` на точном скачанном архиве.

#### Scenario: Публикация релиза запускает подпись

- **GIVEN** GitHub-релиз тега `vX.Y.Z` с ассетами `code-scanner-X.Y.Z.tgz` и
  `code-scanner-X.Y.Z.tgz.sha256`
- **WHEN** релиз опубликован и workflow скачал ассеты, проверил контрольную
  сумму, подписал архив и проверил `bundle` с ожидаемыми `identity` и
  `issuer`
- **THEN** в релизе появляется ровно один новый ассет
  `code-scanner-X.Y.Z.tgz.sigstore.json`, проверенный повторно после загрузки

### Requirement: Проверка bundle подписи до и после загрузки

До загрузки workflow SHALL проверить свежий `bundle` командой
`cosign verify-blob` с точными литералами: идентичность
`https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/<тег>`
и `issuer` `https://token.actions.githubusercontent.com`. Только после
успешной проверки workflow SHALL загрузить в релиз ровно один новый ассет —
`code-scanner-X.Y.Z.tgz.sigstore.json` — и SHALL проверить скачанный обратно
`bundle` тем же `cosign verify-blob`.

#### Scenario: Публикация релиза запускает подпись

- **GIVEN** GitHub-релиз тега `vX.Y.Z` с ассетами `code-scanner-X.Y.Z.tgz` и
  `code-scanner-X.Y.Z.tgz.sha256`
- **WHEN** релиз опубликован и workflow скачал ассеты, проверил контрольную
  сумму, подписал архив и проверил `bundle` с ожидаемыми `identity` и
  `issuer`
- **THEN** в релизе появляется ровно один новый ассет
  `code-scanner-X.Y.Z.tgz.sigstore.json`, проверенный повторно после загрузки

### Requirement: Ошибки подписи и повторная подпись релиза

При любой ошибке — неверный тег, отсутствующий архив или файл контрольной
суммы, несовпадение контрольной суммы, ошибка подписи или проверки, ошибка
загрузки — workflow SHALL завершаться ненулевым кодом и SHALL NOT загружать
`bundle`. Частичный
набор ассетов публиковаться SHALL NOT. Повторная подпись SHALL заменять
прежний `bundle` этого тега только после успешной проверки нового.

#### Scenario: Ошибка проверки не публикует подпись

- **GIVEN** несовпадение контрольной суммы, ошибка `cosign` или несовпадение
  `identity`/`issuer`
- **WHEN** workflow завершает шаг проверки с ненулевым кодом
- **THEN** `bundle` не загружается, релиз остаётся без подписи, а выпускающий
  не распространяет архив

#### Scenario: Ручной запуск на теге

- **WHEN** выпускающий повторно запускает `release-sign.yml` вручную с тегом
  релиза
- **THEN** workflow подписывает тот же архив и заменяет `bundle` только после
  успешной проверки, а прежний `bundle` не остаётся рядом с новым

### Requirement: Независимая истина подписи при установке

Ожидаемые `SIGNER_IDENTITY` и `SIGNER_ISSUER` SHALL быть независимой истиной:
точными публичными литералами в `SECURITY.md` основной ветки. Их SHALL NOT
выводить из `bundle` или ассетов релиза. Для нового релиза отсутствие
ожидаемого `.sigstore.json` или несовпадение `identity`/`issuer` SHALL
останавливать установку до распаковки; перехода на проверку только по
SHA-256 SHALL NOT быть.

#### Scenario: Потребитель проверяет подпись до распаковки

- **GIVEN** новый релиз с `.tgz`, `.sha256` и `.sigstore.json`
- **WHEN** потребитель берёт `SIGNER_IDENTITY` и `SIGNER_ISSUER` из
  `SECURITY.md` основной ветки
- **THEN** до вызова `tar` он проверяет SHA-256 и `cosign verify-blob` с этими
  литералами; при отсутствии подписи или несовпадении установка
  останавливается без распаковки и без отката к проверке только по SHA

### Requirement: Подпись только для новых релизов

Требование SHALL применяться только к новым релизам. Релизы `v0.3.1` и более
ранние SHALL оставаться неподписанными: их ассеты SHALL NOT перевыпускаться,
подписываться задним числом или переписываться, а для них сохраняется прежняя
проверка SHA-256.

#### Scenario: Старые релизы остаются неподписанными

- **GIVEN** релизы `v0.3.1` и более ранние
- **WHEN** документация или выпускающий обращается к их ассетам
- **THEN** они остаются неподписанными, не перевыпускаются и проверяются по
  прежней инструкции SHA-256
