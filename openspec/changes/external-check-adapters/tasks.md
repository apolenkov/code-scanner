# Задачи

- [x] 1. Базовая линия: на SHA основы записать число тестов `agw`, `pi`, `custom` и общее (`pnpm test`) — сюда и в карточку 894.
- [x] 2. Тест границы ядра (D2) и стоп-список (D7): сначала красные, затем зелёные.
- [x] 3. Глобальный запрет `fetch` без внедрения в vitest (D6).
- [x] 4. Набор потоков по умолчанию — `oss`; сообщение «внешняя проверка выключена» (D4); подсказка preflight; значения по умолчанию в дашборде, `demo-config.ts`, `cli-smoke.mjs`.
- [x] 5. Адрес AGW из `AGW_BASE_URL`, без константы; preflight; контрактные тесты на заглушке (D1, D3).
- [x] 6. (golden не менялись: явные потоки сохраняют прежние значения, D5.) Golden-файлы по D5, отдельным коммитом.
- [x] 7. README, ONBOARDING, docs/architecture.md, docs/usage.md, docs/checks.md, контекст openspec/config.yaml; удалённые термины в docs/removed-terms.txt.
- [ ] 8. `format:check`, `lint`, `typecheck`, `spec:check`, `repo:lint`, `build`, `test`; gitleaks по diff; CI зелёный; ревью Codex high по diff, не больше 3 кругов.
