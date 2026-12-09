# cli-contract Delta

## ADDED Requirements

### Requirement: Signed local release archives

Существующее правило локальной сборки и проверки архива остаётся в силе;
это требование добавляет к нему подпись для новых релизов. Релизный архив
`code-scanner-X.Y.Z.tgz`, собранный локально, MUST сопровождаться подписью
`cosign` и проверенным `bundle` `code-scanner-X.Y.Z.tgz.sigstore.json`.
Подпись MUST создаваться локально командой
`cosign sign-blob --bundle "$archive.sigstore.json" "$archive"`. `bundle` MUST
проверяться на том же точном архиве командой
`cosign verify-blob --bundle "$archive.sigstore.json" --certificate-identity "${SIGNER_IDENTITY:?}" --certificate-oidc-issuer "${SIGNER_ISSUER:?}" "$archive"`
до публикации.

Ожидаемые `SIGNER_IDENTITY` и `SIGNER_ISSUER` MUST быть независимой истиной:
точными публичными литералами, которые выпускающий передаёт потребителю по
отдельному аутентифицированному каналу. Их MUST NOT выводить из `bundle` или
ассетов релиза.

Публикация MUST прекращаться при любой ошибке. При ошибке сборки, подписи или
проверки ни один артефакт MUST NOT загружаться; старый `bundle` MUST удаляться
перед повторной подписью; частичный набор MUST NOT публиковаться. В релиз
MUST попадать ровно три файла: `code-scanner-X.Y.Z.tgz`,
`code-scanner-X.Y.Z.tgz.sha256` и `code-scanner-X.Y.Z.tgz.sigstore.json`, и
только после успешного завершения всех команд. Для нового релиза отсутствие
ожидаемого `.sigstore.json` или несовпадение `identity`/`issuer` MUST
останавливать установку до распаковки; перехода на проверку только по
SHA-256 MUST NOT быть.

Подпись MUST быть `keyless`: `cosign` создаёт эфемерный ключ и публичную
запись прозрачности `Rekor` под публичной идентичностью подписанта. Личный
долгоживущий ключ MUST NOT использоваться. CI, рабочие процессы и
автоматическая публикация MUST NOT меняться.

Требование MUST применяться только к новым релизам. Релизы `v0.3.1` и более
ранние MUST оставаться неподписанными: их ассеты MUST NOT перевыпускаться,
подписываться задним числом или переписываться, а для них сохраняется прежняя
проверка SHA-256.

#### Scenario: Publisher signs and verifies the exact archive

- **GIVEN** собранный и проверенный `code-scanner-X.Y.Z.tgz`
- **WHEN** выпускающий интерактивно выполняет `cosign sign-blob`, а затем
  `cosign verify-blob` с ожидаемыми `SIGNER_IDENTITY` и `SIGNER_ISSUER` на
  этом же архиве
- **THEN** `bundle` создан на точном архиве, проверка прошла, и только после
  этого три файла вручную загружаются в релиз тега.

#### Scenario: Failed signature or stale bundle blocks publication

- **GIVEN** ошибка `cosign`, несовпадение `identity`/`issuer` или старый
  `.sigstore.json` от предыдущего запуска
- **WHEN** повторяется подпись или проверка
- **THEN** старый `bundle` удалён до подписи, при любой ошибке публикация
  остановлена, а частичный набор не загружен.

#### Scenario: Consumer verifies before extracting bytes

- **GIVEN** новый релиз с `.tgz`, `.sha256` и `.sigstore.json`
- **WHEN** потребитель получает `SIGNER_IDENTITY` и `SIGNER_ISSUER` по
  отдельному аутентифицированному каналу
- **THEN** до вызова `tar` он проверяет SHA-256 и `cosign verify-blob` с этими
  литералами; при отсутствии подписи или несовпадении установка
  останавливается без распаковки и без отката к проверке только по SHA.

#### Scenario: Legacy unsigned releases stay unsigned

- **GIVEN** релизы `v0.3.1` и более ранние
- **WHEN** документация или выпускающий обращается к их ассетам
- **THEN** они остаются неподписанными, не перевыпускаются и проверяются по
  прежней инструкции SHA-256.
