# Задачи

- [x] Тест (RED): тег на `HEAD` сверяется с версией, при расхождении `main`
      падает до упаковки; коммит без тега собирается.
- [x] `tools/release-tarball.ts`: тег берётся из
      `git describe --tags --exact-match`, переменная `$CI_COMMIT_TAG` больше
      не используется.
- [x] Удалены `.gitlab-ci.yml` и заглушка `tools/ci/seccomp-pwrite-shim.*`;
      тест `apps/cli/src/ui-queue-persistence.test.ts` не ссылается на CI и
      `LD_PRELOAD`.
- [x] Проверки: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
      `pnpm spec:check`, `pnpm repo:lint`, `pnpm build`, `pnpm test`.
- [x] Документы: README (раздел «Выпуск релиза»), CONTRIBUTING, ONBOARDING,
      ADR 0023, `.ls-lint.yml`, `lychee.toml`; дельта `cli-contract`
      обновлена. Новых удалённых пользовательских терминов нет — запись в
      `docs/removed-terms.txt` не нужна.
