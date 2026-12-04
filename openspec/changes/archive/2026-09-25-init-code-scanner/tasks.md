# Tasks: init-code-scanner

## 1. Scaffolding и политика качества

- [x] 1.1 pnpm workspace + package.json root (engines node>=26<27,
      packageManager pin, scripts lint/format:check/typecheck/test/build/
      spec:check), .nvmrc, .gitignore, .prettierrc + .prettierignore
- [x] 1.2 tsconfig.base.json (строгость sample-app: strict,
      exactOptionalPropertyTypes, noUncheckedIndexedAccess, verbatimModuleSyntax,
      isolatedModules, noUnusedLocals/Parameters, noImplicitOverride/Returns,
      noFallthroughCasesInSwitch) + per-package tsconfig
- [x] 1.3 eslint flat config: eslint-config/{core,sonarjs,immutability,
      boundaries,jsdoc,overrides}.ts адаптированные (boundaries под наш layout:
      domain-чистота core, detectors subpackage barrels, suppression ban);
      eslint . --max-warnings 0 зелёный на пустых src
- [x] 1.4 vitest.base.config.ts + per-package vitest.config; openspec
      config.yaml + `openspec validate --all --strict` в гейт
- [x] 1.5 AGENTS.md (команды, инварианты, конвенции), README.md (usage,
      threat-model summary, egress per stream), LICENSE decision pending owner

## 2. packages/core — domain + application

- [x] 2.1 domain: FindingKind/Severity/Confidence/Finding/FileItem/Verdict/
      SkippedReason типы; чистый, без I/O (тест: импортный boundary)
- [x] 2.2 application: Detector port, DetectorInput/Result, ScanConfig;
      fusion.service (dedupe по span, multi-detector merge, confidence boost) —
      TDD
- [x] 2.3 application: masking.service (excerpt mask, reveal-флаг) — TDD
- [x] 2.4 infrastructure: git-discovery.adapter (`git ls-files -s`, modes
      symlink/gitlink → skipped; untracked исключены) — TDD на записанном выводе
- [x] 2.5 infrastructure: encoding.adapter (UTF-8 strict → cp1251 iconv-lite →
      skipped(encoding)); binary sniff — TDD
- [x] 2.6 infrastructure: content-hasher (sha256), cache.adapter
      (sha256+detectorVersion+configHash ключ, атрибуция всем путям) — TDD
- [x] 2.7 application: scan-orchestrator (pipeline: discover→per-file→3 потока
      с семафорами→fusion→verdicts; ошибка детектора ≠ crash; resumable) — TDD
- [x] 2.8 infrastructure: worker-pool (worker_threads для regex-задач oss) — TDD

## 3. packages/detectors

- [x] 3.1 oss/: gitleaks.adapter — corp-TOML генерация (secrets default +
      домены + маркеры), run по dir, пересечение с tracked-set, temp JSON 0600 +
      маскирование + удаление — контрактные тесты на fake spawn + fixture JSON
- [x] 3.2 oss/: fio-rules engine (кириллические ФИО шаблоны, stoplist,
      roster `--names-file` → high confidence, bounded patterns) — TDD +
      pathological-input fixture
- [x] 3.3 agw/: agw.adapter — порт agw.ts с исправлениями (scores:null ok,
      mapping с type, no overwrite), retry/backoff, chunking line-aligned+overlap,
      position recovery (order-correspondence, normalized fallback, degraded
      file-level) — контрактные тесты на записанных ответах + cyrillic/emoji
      фикстуры
- [x] 3.4 pi/: slim-профиль files (settings.json+models.json, gateway,
      trust never, no packages/mcp); pi.adapter — spawn contract, JSONL parse
      message_end, strict verdict schema, excerpt-verify по строке, timeout kill,
      pool 4, usage-учёт — контрактные тесты на fake spawn
- [x] 3.5 code-secret-scan skill (`src/pi/code-secret-scan.md`,
      `disable-model-invocation: true`; на файл — одно обращение
      `/skill:code-secret-scan` через stdin, контент в BEGIN/END-маркерах;
      загрузка `--skill` при выключенном discovery `--no-skills`): просит
      strict JSON {findings:[{kind,line,excerpt,rationale}]} — версия через
      detectorVersion

## 4. packages/report + apps/viewer

- [x] 4.1 report: writer (findings.json со schemaVersion + deterministic
      ordering, summary.json, remediation-plan.md по kind-шаблонам без
      plaintext, копия viewer index.html) — TDD + golden fixture
- [x] 4.2 viewer: React+Tailwind single-file build (vite-plugin-singlefile):
      таблица файлов, таблица находок, фильтры есть/нет+kind+detector+severity+
      directory, group-by, file detail — компонентные тесты jsdom
- [x] 4.3 cli: parseArgs, preflight (gitleaks/pi/env/profile/repo),
      exit-коды 0/1/2 + --no-fail, serve (node:http loopback static) — TDD
- [x] 4.4 config layer: `code-scanner.config.json` + `--config`,
      auto-discovery в корне repo, precedence CLI>config>default,
      strict-валидация (unknown keys/диапазоны → exit 2) — TDD

## 5. E2E и верификация

- [x] 5.1 fixtures/corpus: тестовый Git-репозиторий с четырьмя основными
      видами находок, чистыми файлами, повторяющимися ФИО, границей фрагмента,
      cp1251, бинарным файлом, symlink, submodule, большим и untracked-файлами,
      враждебным AGENTS.md и инструкцией внутри файла; e2e-тесты с подменёнными
      детекторами и эталонными findings/summary; два прогона дают одинаковый результат
- [x] 5.2 masking-тест: посаженный секрет отсутствует в report без --reveal
- [x] 5.3 scale-smoke: генератор ~5k-файлового синтетического repo, прогон
      oss+regex (без внешних) — throughput/память зафиксированы в docs
- [x] 5.4 test:live (opt-in): synthetic canary к production AGW и pi slim —
      ручной запуск, результат в docs/evidence
- [x] 5.5 Гейты: eslint --max-warnings 0, tsc6 typecheck, vitest, prettier
      --check, openspec validate --all --strict — все зелёные
- [x] 5.6 Финал: astra_reviewer на кандидате; backlog TASK-065 финализация
