# Выпуск релиза

Лёгкие проверки `pr.yml` идут на каждый PR, а полный CI собирает проект и
проверяет коммит по ручному запуску (`gh workflow run ci.yml`, ADR 0026); сборка релизного архива остаётся локальной, полный гейт
`pnpm check:full` выполняется локально вручную (набор отправки в pre-push короче). Подпись
выпуска выполняет отдельный workflow
[`release-sign.yml`](../.github/workflows/release-sign.yml) в GitHub Actions:
при публикации релиза он добавляет в него `bundle` `cosign` в режиме
`keyless`. Интерактивного входа выпускающего, личного ключа и секретов нет.

Поднимите версию одним коммитом в PR: `version` в корневом `package.json` и
в `apps/cli/package.json`, `CLI_VERSION` в `apps/cli/src/args/args.ts`; тест
`args.test.ts` сверяет `CLI_VERSION` с `package.json`. После слияния в `main`
создайте на актуальном `main` аннотированный тег и отправьте его:
`git tag -a vX.Y.Z -m "code-scanner X.Y.Z"` и `git push origin vX.Y.Z`.

Соберите и проверьте архив из этого тега во временном клоне: путь репозитория
попадает в имена каталогов `node_modules/.pnpm`, и архив, собранный в домашней
папке, `verify` отклонит.

```bash
d=$(mktemp -d /tmp/code-scanner-release.XXXXXX)
git clone --branch vX.Y.Z https://github.com/apolenkov/code-scanner.git "$d/src"
cd "$d/src"
pnpm install --frozen-lockfile
pnpm build
node tools/release-archive/release-tarball.ts
(cd dist/release && shasum -a 256 -c code-scanner-X.Y.Z.tgz.sha256)
node tools/release-archive/release-tarball.ts verify dist/release/code-scanner-X.Y.Z.tgz
```

`tools/release-archive/release-tarball.ts` кладёт в `dist/release` архив и файл контрольной
суммы `code-scanner-X.Y.Z.tgz.sha256`. Он падает, если версии в `package.json`,
`apps/cli/package.json` и `CLI_VERSION` расходятся, а также если на коммите
есть тег и он не равен `v<version>`. Если тега нет, сравнение
тега пропускается. Все записи архива получают время коммита, а в заголовке gzip
нет времени и имени файла. `verify` проверяет список файлов архива, одну дату у
всех записей, заголовки без учётной записи и времени сборки и отсутствие пути
домашней папки (`Users`, `home` или `root` на любой глубине) в именах, затем
запускает `--version` и скан синтетического секрета из распакованной копии
во временном каталоге вне репозитория. На Linux вместо `shasum -a 256 -c`
работает `sha256sum -c`.

## Подпись и публикация

Подпись выполняет workflow
[`release-sign.yml`](../.github/workflows/release-sign.yml) в GitHub Actions.
Он запускается только вручную и только на теге релиза (`workflow_dispatch` →
«Use workflow from: tag vX.Y.Z»); публикация релиза его не запускает. Workflow получает короткоживущий OIDC-токен GitHub Actions
(`id-token: write`), скачивает из релиза архив и `.sha256`, проверяет
контрольную сумму, подписывает архив `cosign sign-blob` в режиме `keyless` и до
загрузки проверяет свежий `bundle` командой `cosign verify-blob` с точной
идентичностью workflow и `issuer`. Только после этой проверки workflow
загружает в релиз `code-scanner-X.Y.Z.tgz.sigstore.json` и проверяет скачанный
обратно `bundle` ещё раз.

Личного долгоживущего ключа, секретов и интерактивного входа нет: `sign-blob`
получает одноразовый ключ от Fulcio и оставляет публичную запись прозрачности
в `Rekor` под идентичностью workflow GitHub Actions.

Порядок выпуска:

1. Соберите и проверьте архив по блокам выше.
2. Отправьте тег и создайте для него черновик GitHub-релиза (не публикуйте).
   Приложите к черновику ровно два файла: `code-scanner-X.Y.Z.tgz` и
   `code-scanner-X.Y.Z.tgz.sha256`, например
   `gh release create vX.Y.Z --draft --verify-tag <архив> <архив>.sha256`.
3. Запустите `Release signature` вручную на теге релиза и дождитесь зелёного
   запуска. Он добавит в черновик третий файл —
   `code-scanner-X.Y.Z.tgz.sigstore.json`.
4. Проверьте, что в черновике ровно три ассета, а запуск workflow зелёный, и
   только затем опубликуйте релиз: `gh release edit vX.Y.Z --draft=false`.

Если workflow упал, не публикуйте черновик и не распространяйте архив.
Откройте лог, исправьте причину и перезапустите workflow на том же теге
вручную. Он скачает ассеты заново, подпишет их и заменит прежний `bundle`
только после успешной проверки. Повторный запуск также нужен, если ассеты
релиза заменили после первой подписи.

`SIGNER_IDENTITY` — точная идентичность workflow для тега:
`https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/vX.Y.Z`;
`SIGNER_ISSUER` — `https://token.actions.githubusercontent.com`. Оба литерала
опубликованы в таблице раздела «Подпись релизов» файла
[SECURITY.md](../SECURITY.md#подпись-релизов) основной ветки. Их нельзя
выводить из `bundle` или ассетов релиза.

Проверка скачанного набора:

```bash
set -eu
TAG=vX.Y.Z
archive=code-scanner-X.Y.Z.tgz
SIGNER_IDENTITY="https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/${TAG}"
SIGNER_ISSUER=https://token.actions.githubusercontent.com
shasum -a 256 -c "$archive.sha256"
cosign verify-blob \
  --bundle "$archive.sigstore.json" \
  --certificate-identity "$SIGNER_IDENTITY" \
  --certificate-oidc-issuer "$SIGNER_ISSUER" \
  "$archive"
```

При ошибке любой команды установка останавливается: для нового релиза
молчаливого перехода на проверку только по SHA нет.

Релизы `v0.3.1` и более ранние остаются неподписанными: для них действуют
только `code-scanner-X.Y.Z.tgz` и `.sha256` по прежней инструкции. Не
подписывайте и не перевыпускайте их задним числом.

Распаковка и запуск — в
[ONBOARDING.md, «Установка из релиза»](../ONBOARDING.md#установка-из-релиза).
Реестр пакетов не используется. Архив не воспроизводим побитово: pnpm
называет каталоги `node_modules/.pnpm/…` по пути сборки, поэтому имена внутри
архива содержат путь временного клона.
