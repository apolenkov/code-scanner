# Proposal: locale-independent-ordering

## Why

Аудит (Wave 4, F-030/F-040) подтвердил кодом: три модуля сортировали строки
через `localeCompare`, и результат зависел от локали/ICU хоста. Это ломало
ровно те контракты, ради которых модули существуют:

- `packages/report/src/deterministic-json.ts` — модуль с шапкой
  «byte-stable cross-platform» выдавал разные байты `findings.json` на
  машинах с разной локалью;
- `packages/detectors/src/custom/custom-config.ts` — материал `Detector.version`
  хешировался из locale-зависимого порядка ключей, поэтому один и тот же
  конфиг давал разные версии/ключи кэша/resume-отпечатки;
- `packages/core/src/infrastructure/git-drift.adapter.ts` — списки дрейфа
  (`filesAdded`/`filesRemoved`/`filesModified`) упорядочивались локалью.

В репозитории уже есть локаль-независимый помощник
(`compareStrings`/`sortedStrings`, packages/core/src/application/compare.ts)
и требование детерминизма в спеке — не хватало применения.

## What Changes

- **Единый компаратор.** Три модуля переходят на `compareStrings`/`sortedStrings`
  (UTF-16 code-unit порядок); `localeCompare` в детерминированных сортировках
  больше не используется.
- **Наблюдаемое поведение.** Байты `findings.json`, `Detector.version` и
  списки дрейфа перестают зависеть от локали хоста: одинаковый вход даёт
  одинаковый выход на любой машине и в любом ICU.
- **Тесты.** Падающие до фикса тесты: порядок ключей `stableStringify`
  (`report-writer.test.ts`), golden-хеш версии при не-ASCII ключах
  (`custom-config.test.ts`, `47a2d470d9f6278f` против collation-порядка
  `0db899e6549419de`), порядок `filesAdded` для `ä.txt`/`z.txt`
  (`git-discovery.adapter.test.ts`).
