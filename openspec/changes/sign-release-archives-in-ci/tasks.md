# Задачи

## Спецификация

- [x] Заменить в `cli-contract-release` добавленное ранее требование о локальной
      подписи требованием о подписи в CI: workflow получает архив из релиза,
      проверяет `.sha256`, подписывает `keyless`, проверяет `bundle` и только
      потом публикует его.
- [x] Изменить требование локальной сборки: CI не собирает и не публикует
      архив и контрольную сумму, но добавляет в релиз проверенную подпись.
- [x] Зафиксировать независимую истину для `SIGNER_IDENTITY`/`SIGNER_ISSUER`
      и отказ от публикации при любой ошибке.

## Реализация

- [x] Добавить `.github/workflows/release-sign.yml` с `id-token: write`,
      `contents: write`, запуском по `release: published` и `workflow_dispatch`,
      проверкой тега и контрольной суммы.
- [x] Поставить `sigstore/cosign-installer` последней стабильной версии по
      реестру на день работы и `cosign` последней стабильной версии.
- [x] Подписать архив `cosign sign-blob --yes --bundle`, проверить
      `cosign verify-blob` с точной идентичностью и `issuer`, загрузить
      `bundle` и проверить скачанный обратно файл.
- [x] Не добавлять сборку архива в CI: workflow не собирает `.tgz`.

## Документация

- [x] Переписать `docs/release.md`, раздел «Подпись и публикация»: подпись
      выполняет workflow, повторный запуск на теге, отказ от публикации при
      ошибке.
- [x] Обновить `CONTRIBUTING.md` и `ONBOARDING.md` без дублирования команд.
- [x] Заполнить таблицу в `SECURITY.md` точной идентичностью workflow и
      `issuer`; убрать требование отдельной релизной учётной записи.
- [x] Отделить неподписанные `v0.3.1` и более ранние релизы.
- [x] Обновить запись в `CHANGELOG.md`.

## Проверки

- [x] Переписать `tools/release-archive/release-signing-docs.test.ts` под CI-подпись.
- [x] Добавить `tools/release-archive/release-signing-workflow.test.ts`: `id-token: write`,
      проверка подписи, отсутствие сборки, загрузка только `bundle`.
- [x] `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm spec:check`,
      `pnpm repo:lint`, `pnpm test` — зелёные.
