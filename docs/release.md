# Выпуск релиза

CI собирает проект и проверяет каждый PR (ADR 0026), но релизных заданий в
нем нет: архив собирается на машине выпускающего, полный гейт выполняется
локально в pre-push.

Поднимите версию одним коммитом в PR: `version` в корневом `package.json` и
в `apps/cli/package.json`, `CLI_VERSION` в `apps/cli/src/args.ts`; тест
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
node tools/release-tarball.ts
(cd dist/release && shasum -a 256 -c code-scanner-X.Y.Z.tgz.sha256)
node tools/release-tarball.ts verify dist/release/code-scanner-X.Y.Z.tgz
```

`tools/release-tarball.ts` кладёт в `dist/release` архив и файл контрольной
суммы `code-scanner-X.Y.Z.tgz.sha256`. Он падает, если версии в `package.json`,
`apps/cli/package.json` и `CLI_VERSION` расходятся, а также если на
коммите есть тег и он не равен `v<version>`. Если тега нет, сравнение
тега пропускается. Все записи архива получают время коммита, а в заголовке gzip
нет времени и имени файла. `verify` проверяет список файлов архива, одну дату у
всех записей, заголовки без учётной записи и времени сборки и отсутствие пути
домашней папки (`Users`, `home` или `root` на любой глубине) в именах каталогов `.pnpm`, затем
запускает `--version` и скан синтетического секрета из распакованной копии
во временном каталоге вне репозитория. На Linux вместо `shasum -a 256 -c`
работает `sha256sum -c`.

Приложите `code-scanner-X.Y.Z.tgz` и `.sha256` к релизу GitHub этого тега;
распаковка и запуск — в [ONBOARDING.md, «Установка из релиза»](../ONBOARDING.md#установка-из-релиза).
Реестр пакетов не используется. Архив не воспроизводим побитово: pnpm
называет каталоги `node_modules/.pnpm/…` по пути сборки, поэтому имена внутри
архива содержат путь временного клона.
