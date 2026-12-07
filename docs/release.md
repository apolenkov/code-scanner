# Выпуск релиза

CI собирает проект и проверяет каждый PR (ADR 0026), но релизных заданий в
нем нет: архив собирается на машине выпускающего, полный гейт выполняется
локально в pre-push.

Поднимите версию одним коммитом в PR: `version` в корневом `package.json` и
в `apps/cli/package.json`, `CLI_VERSION` в `apps/cli/src/args.ts`; тест
`args.test.ts` сверяет `CLI_VERSION` с `package.json`. После слияния в `main`
создайте на актуальном `main` аннотированный тег и отправьте его:
`git tag -a vX.Y.Z -m "code-scanner X.Y.Z"` и `git push origin vX.Y.Z`.

На этом коммите соберите и проверьте архив:

```bash
pnpm build
node tools/release-tarball.ts
(cd dist/release && shasum -a 256 code-scanner-X.Y.Z.tgz > code-scanner-X.Y.Z.tgz.sha256 \
  && shasum -a 256 -c code-scanner-X.Y.Z.tgz.sha256)
node tools/release-tarball.ts verify dist/release/code-scanner-X.Y.Z.tgz
```

`tools/release-tarball.ts` падает, если версии в `package.json`,
`apps/cli/package.json` и `CLI_VERSION` расходятся, а также если на
коммите есть тег и он не равен `v<version>`. Если тега нет, сравнение
тега пропускается. `verify` проверяет список файлов архива,
запускает `--version` и скан синтетического секрета из распакованной копии
во временном каталоге вне репозитория. На Linux вместо `shasum -a 256`
работает `sha256sum` (для проверки — `sha256sum -c`).

Приложите `code-scanner-X.Y.Z.tgz` и `.sha256` к релизу GitHub этого тега;
распаковка и запуск — в [ONBOARDING.md, «Установка из релиза»](../ONBOARDING.md#установка-из-релиза).
Реестр пакетов не используется. Архив не воспроизводим побитово: pnpm
называет каталоги `node_modules/.pnpm/…` по пути сборки машины, поэтому имена
внутри архива содержат этот путь; на работу не влияет.
