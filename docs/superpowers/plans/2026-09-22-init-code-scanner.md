# code-scanner Implementation Plan

> **Статус: архивный план (superseded).** Документ описывает исполнение
> начального батча и сохранён как историческое свидетельство: чекбоксы и
> таймлайн отражают момент написания и не являются списком текущих задач.
> Шаг 11a описывает историческую реализацию дополнительной проверки находок
> моделью Jev; владелец исключил эту
> возможность из продукта 2026-09-23. Судья не входит в текущий объём работ.
> Не запускайте шаги и проверки из этого плана.
> Пути в тексте задач (например, `apps/cli/bin/code-scanner`,
> `docs/perf.md`) соответствуют плану на момент написания и могут не
> существовать — актуальные структура и команды описаны в `README.md`,
> требования — в `openspec/specs/`, результаты
> scale-smoke — в `docs/scale-smoke.md`. 2026-09-26: изменение
> заархивировано — ссылки на его материалы (proposal/design/tasks и
> дельта-спеки) перенаправлены в
> `openspec/changes/archive/2026-09-25-init-code-scanner/`.

> Указание ниже относится только к исходному исполнению. Не запускайте этот
> архивный план или его шаги. Чекбоксы `[ ]` сохранены как исторические записи.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CLI `code-scanner scan <git-path>` прогоняет tracked-файлы через три детектора (AGW service, pi-agent per-file, gitleaks+ФИО-regex) и пишет каталог-отчёт (single-file HTML viewer + findings.json + summary.json + remediation-plan.md) с маскированием по умолчанию.

**Architecture:** onion/hex pnpm-монорепо: `packages/core` (domain+application+infra ports), `packages/detectors` (agw/pi/oss адаптеры), `packages/report` (writer+templates), `apps/cli` (composition root), `apps/viewer` (React single-file). Спека: `openspec/changes/archive/2026-09-25-init-code-scanner/` — дизайн и дельта-спеки там; этот план реализует их.

**Tech Stack:** Node 26, pnpm 12.5.1, TypeScript 6 (`tsc6`), Vitest 4, ESLint flat (sample-app-политика), gitleaks 8.30.1 (внешний бинарь), pi 0.87.0 (внешний CLI), iconv-lite (cp1251).

**Spec:** `openspec/changes/archive/2026-09-25-init-code-scanner/{proposal,design,tasks}.md` + `specs/*/spec.md`

## Global Constraints

- ESM-only, `"type":"module"`; относительные импорты с `.js` specifier; `verbatimModuleSyntax` → `import type`.
- Node `>=26 <27`; packageManager `pnpm@12.5.1`; никаких npm/yarn.
- ESLint `--max-warnings 0`: no-explicit-any, no-non-null-assertion, no-unsafe-*, no-floating-promises, no-magic-numbers (ignore -1/0/1/2), sonarjs (cognitive-complexity ≤10, os-command → spawn args-array), `let` ban в production src, unicorn filename kebab-case, max-lines 300.
- Именование файлов: kebab-case + роль-суффикс (`*.port.ts`, `*.adapter.ts`, `*.service.ts`, `*.test.ts`, `*.fixture.ts`).
- Безопасность: никакого контента файлов/значений секретов/ключей в логах и персистентных артефактах без `--reveal`; spawn только с массивом аргументов; env-allowlist для детей.
- Все внешние вызовы изолированы за адаптерами с инъекцией (`fetch`, `spawn`) — контрактные тесты без сети/процессов.
- TDD: сначала failing test, потом реализация. Каждая задача заканчивается `pnpm vitest run` зелёным + коммитом.

## Review Focus

Спека молчит о следующих входах — тесты закреплены в задачах-владельцах:

1. Пустой репозиторий / все файлы skipped → exit 0, валидный пустой отчёт (Task 10).
2. AGW mapping с `original`, отсутствующим в тексте verbatim (whitespace-нормализация) → degraded file-level, не drop (Task 6).
3. pi возвращает markdown-обёртку вокруг JSON (```json fences) → извлечение JSON до парсинга (Task 7).
4. Файл ровно на границе AGW_CHUNK_BYTES и сущность на стыке → ровно одна находка (Task 6).
5. Roster-файл с CRLF/BOM/пустыми строками → корректный парсинг имён (Task 5).

---

### Task 1: Scaffolding — workspace, strict configs, lint-policy

**Files:**

- Create: `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `.gitignore`, `.prettierrc.json`, `.prettierignore`, `tsconfig.base.json`, `eslint.config.ts`, `eslint-config/{core,sonarjs,immutability,boundaries,overrides}.ts`, `tools/types/eslint-plugin-jsx-a11y.d.ts`, `vitest.base.config.ts`, `AGENTS.md`, `README.md`
- Create package stubs: `apps/cli/package.json`, `apps/viewer/package.json`, `packages/{core,detectors,report}/package.json`, каждый `tsconfig.json` + `src/index.ts` placeholder + `vitest.config.ts`

**Details:**

- `pnpm-workspace.yaml`: `packages: [apps/*, packages/*]`; catalog: `@types/node:26.4.0`, `tsx:^4.23.13`, `react:^19.2.8`, `react-dom:^19.2.8`, `@types/react:^19.2.18`, `vite:>=8.1.5 <9` (override), `tailwindcss:^4`, `@tailwindcss/vite:^4`, `vite-plugin-singlefile`, `lucide-react`, `iconv-lite:^1.6.1`, `@types/iconv-lite`; `minimumReleaseAge: 10080` (7d quarantine); allowBuilds esbuild:true.
- `package.json` root: name `code-scanner`, private, type module, engines `>=26 <27`, packageManager `pnpm@12.5.1`; scripts: `lint` = `eslint . --max-warnings 0`, `format`/`format:check` prettier, `typecheck` = `pnpm -r --if-present run typecheck`, `test` = `pnpm -r --if-present run test`, `build` = `pnpm -r --if-present run build`, `spec:check` = `openspec validate --all --strict`. devDeps как у sample-app (eslint 10, typescript-eslint 8.68, typescript `npm:@typescript/typescript6@^6.0.2`, vitest 4.1.11, @vitest/coverage-v8, prettier 3.9.6, tsx catalog, eslint plugins: simple-import-sort, unicorn, unused-imports, sonarjs, functional, import-x, jsdoc, jsx-a11y, react, react-hooks, react-compiler, @vitest/eslint-plugin, @eslint-community/eslint-plugin-eslint-comments, eslint-import-resolver-typescript, @fission-ai/openspec 1.13.0).
- `tsconfig.base.json` = verbatim sample-app (strict + exactOptionalPropertyTypes + noUncheckedIndexedAccess + verbatimModuleSyntax + isolatedModules + paths для `@codescan/*` → `packages/*/src` и `apps/*/src`).
- `eslint-config/core.ts`: sample-app core.ts БЕЗ react-специфичных правил в базовом блоке (react/jsx-a11y/react-hooks/react-compiler переносятся в overrides scoped `apps/viewer/**`); ignores: node_modules, dist, coverage, openspec, .agents, fixtures.
- `boundaries.ts`: zones — `packages/core/src/domain/**` не импортирует ничего кроме domain; `packages/detectors/src/{agw,pi,oss}` — взаимные импорты только через sibling `index.ts`; запрет импорта `node:child_process`/`node:fs` в `packages/core/src/domain` и `application` (I/O только в infrastructure).
- `overrides.ts`: test-contour relaxations (как sample-app) + react-правила для `apps/viewer`.
- Per-package `package.json`: `"name":"@codescan/<x>"`, type module, `"exports":{".":"./src/index.ts"}` (source-consumption через paths/vitest; cli собирается tsc6 в dist для bin), scripts `typecheck`/`test`/`build`.

**Steps:**

- [ ] Создать файлы конфигурации по списку выше.
- [ ] `pnpm install` — успешно (quarantine: при отказе пакета — зафиксировать и выбрать версию старше 7 дней).
- [ ] `pnpm lint && pnpm typecheck` — зелёные на placeholder src.
- [ ] Commit: `chore: workspace scaffolding with strict lint/type policy`.

### Task 2: core domain — типы находок, verdicts, Detector port

**Files:**

- Create: `packages/core/src/domain/finding.ts`, `packages/core/src/domain/file-item.ts`, `packages/core/src/domain/verdict.ts`, `packages/core/src/domain/finding-kind.ts`, `packages/core/src/application/detector.port.ts`, `packages/core/src/index.ts`, тесты `*.test.ts` рядом.

**Interfaces (consumes/produces для всех последующих задач):**

```ts
// domain/finding-kind.ts
export const FINDING_KINDS = [
  "person-name",
  "internal-domain",
  "credential-secret",
  "confidentiality-marker",
  "agw-entity",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
export type DetectorId = "agw" | "pi" | "oss";
export type Confidence = "low" | "medium" | "high";
export type Severity = "low" | "medium" | "high";

// domain/finding.ts
export interface FindingSpan {
  readonly startLine: number;
  readonly endLine: number;
}
export interface Finding {
  readonly id: string; // sha256(file+kind+startLine+detector)[:16]
  readonly paths: readonly string[];
  readonly kind: FindingKind;
  readonly detectors: readonly DetectorId[];
  readonly severity: Severity;
  readonly span?: FindingSpan;
  readonly excerpt: string; // замаскирован (см. Task 3 masking)
  readonly confidence: Confidence;
  readonly detectorVersion: string;
}

// domain/file-item.ts
export type SkipReason =
  "binary" | "encoding" | "size" | "symlink" | "submodule" | "untracked";
export interface FileItem {
  readonly path: string; // repo-relative POSIX
  readonly absPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly text: string; // уже декодированный UTF-8
  readonly duplicateOf?: string; // первый путь группы по sha256
}

// application/detector.port.ts
export interface DetectorInput {
  readonly item: FileItem;
  readonly signal: AbortSignal;
}
export interface DetectorSuccess {
  readonly status: "ok";
  readonly findings: readonly Finding[];
}
export interface DetectorError {
  readonly status: "error";
  readonly code: string;
}
export type DetectorResult = DetectorSuccess | DetectorError;
export interface Detector {
  readonly id: DetectorId;
  readonly version: string;
  scan(input: DetectorInput): Promise<DetectorResult>;
}
```

**Steps (TDD):**

- [ ] failing test: `finding` round-trip через JSON идентичен; `FINDING_KINDS` покрывает маппинг `PERSON→person-name` (функция `kindFromAgwType(type:string):FindingKind` — `PERSON`/`PHONE_NUMBER`→`person-name`? Нет: `PHONE_NUMBER`→`agw-entity`? Решение: `PERSON`→`person-name`, `EMAIL`→`agw-entity`, остальное→`agw-entity`; таблица в finding-kind.ts).
- [ ] Реализация типов + `kindFromAgwType` + `stableFindingId(file,kind,line,detector)` (sha256 hex 16).
- [ ] `pnpm --filter @codescan/core test` зелёный; commit `feat(core): finding domain model`.

### Task 3: masking.service + fusion.service (application, чистые функции)

**Files:** `packages/core/src/application/masking.service.ts`, `fusion.service.ts`, тесты.

```ts
export const maskSecret = (value: string): string =>
  value.length <= 4 ? "…" : `${value.slice(0,2)}…${value.slice(-2)}` + ` [${value.length}]`;
// maskExcerpt(value, reveal) → reveal ? value : maskSecret(value)

export interface RawFindingInput { /* то, что отдают детекторы до нормализации */ }
export const fuseFindings = (findings: readonly Finding[]): readonly Finding[];
// merge rule: same (paths[0], kind) && spans overlap (или оба без span) → merge:
// detectors union sorted, severity=max, confidence: low→medium при ≥2 детекторах
```

- [ ] failing tests: mask короткое/длинное; merge two detectors same span; разные kind не сливаются; оба без span + same kind+file → merge.
- [ ] Реализация; tests green; commit `feat(core): masking + fusion`.

### Task 4: infrastructure — discovery, encoding, hashing, cache

**Files:** `packages/core/src/infrastructure/{git-discovery.adapter.ts, encoding.adapter.ts, file-source.adapter.ts, cache.adapter.ts}`, тесты.

```ts
export interface DiscoveredEntry { path:string; absPath:string; mode:number; }
export const listTrackedFiles = (repoRoot:string, exec=execFile): Promise<DiscoveredEntry[]>;
// git ls-files -s → parse "mode hash stage\tpath"; mode 120000→symlink,160000→submodule
export const decodeFile = (buf:Buffer): {ok:true;text:string}|{ok:false;reason:"binary"|"encoding"};
// NUL в первых 8KiB → binary; new TextDecoder("utf-8",{fatal:true}) → cp1251 через iconv-lite → encoding
export interface CacheStore { get(key:string):Finding[]|undefined; set(key:string,f:Finding[]):void; flush():Promise<void>; }
export const cacheKey = (sha256:string, detectorVersion:string, configHash:string):string;
```

- [ ] failing tests: parse ls-files -s (symlink/gitlink); decode utf8/cp1251/binary; cacheKey стабилен и различается по version.
- [ ] Реализация (spawn git через `node:child_process` execFile args-array; iconv-lite decode cp1251).
- [ ] tests green; commit `feat(core): discovery/encoding/cache`.

### Task 5: detectors/oss — gitleaks adapter + ФИО regex engine

**Files:** `packages/detectors/src/oss/{gitleaks.adapter.ts, corp-toml.ts, fio-rules.ts, fio-worker.ts, index.ts}`, `packages/detectors/src/oss/*.test.ts`, `fixtures/gitleaks-report.fixture.json`.

```ts
// corp-toml.ts — генерация TOML: extend.useDefault + [[rules]] internal-domain
// (escaped домены из config.domains) + confidentiality-marker keywords
export const buildGitleaksConfig = (domains:readonly string[], markers:readonly string[]):string;
// gitleaks.adapter.ts — spawn("gitleaks",["dir",root,"--report-format","json","--report-path",tmp,"--redact=100"?]) —
// НЕТ: --redact режет Match; используем полный JSON в tmp 0600, маскируем при нормализации
// intersect с trackedSet: Set<string> путей; findings вне set → drop
// fio-rules.ts — PATTERNS: /[А-ЯЁ][а-яё]+\s+[А-ЯЁ]\.\s?[А-ЯЁ]\./g (Фамилия И.О.),
// /[А-ЯЁ]\.\s?[А-ЯЁ]\.\s?[А-ЯЁ][а-яё]+/g, /[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+/ (Имя Фамилия) + STOPLIST + roster Set
// fio-worker.ts — worker_threads pool: runRegexScan(text, roster) → spans; bounded regex (no nested quantifiers)
```

- [ ] failing tests: corp-TOML генерирует валидный TOML с escaped доменом; normalize gitleaks fixture JSON → findings (drop untracked, mask Secret); fio-rules находит «Иванов И. И.», отсекает stoplist («Версия 1. 2.» и т.п.), roster→high confidence; pathological input (10k повторов «Аа Аа ») < 200ms.
- [ ] Реализация; worker pool с очередью задач.
- [ ] tests green; commit `feat(detectors): oss gitleaks + fio regex`.

### Task 6: detectors/agw — адаптер с исправленным контрактом

**Files:** `packages/detectors/src/agw/{agw.adapter.ts, agw-client.ts, position-recovery.ts, chunking.ts, index.ts}`, тесты, `fixtures/agw-*.fixture.json` (записанные ответы: submit/poll/mapping; scores:null; FAILED; malformed).

```ts
// agw-client.ts — переработанный порт agw.ts: evaluateAgw(text,cfg,fetchImpl)
// → {anonymizedText, entities:[{original,placeholder,type}]}; scores:null OK;
// retry 429/5xx с backoff ≤3 внутри deadline; AgwError codes сохранить
// position-recovery.ts
export const recoverPositions = (source:string, entities:readonly AgwEntity[]):
  readonly {entity:AgwEntity; span?:FindingSpan; confidence:Confidence}[];
// verbatim search all occurrences → order-correspondence с placeholder order →
// fallback: normalized whitespace search → file-level (span undefined, low)
// chunking.ts: splitLineAligned(text, maxBytes, overlapBytes) → {text, lineOffset}[]
```

- [ ] failing tests: полный цикл fake fetch; scores:null; poll FAILED; 429→retry→200; «Иванов»×5 с 2 заменами → корректные span или degraded; chunk-boundary entity найдена один раз; mapping duplicates не теряются.
- [ ] Реализация; commit `feat(detectors): agw adapter`.

### Task 7: detectors/pi — slim profile + spawn adapter

**Files:** `packages/detectors/pi-profile/{settings.json,models.json}` (assets пакета), `packages/detectors/src/pi/{pi.adapter.ts, verdict-schema.ts, jsonl-parse.ts, index.ts}`, `packages/detectors/src/pi/system-prompt.md`, тесты.

````ts
// spawn args (exact):
[
  "--mode",
  "json",
  "-p",
  "--no-session",
  "--no-tools",
  "--no-extensions",
  "--no-skills",
  "--no-context-files",
  "--no-approve",
  "--thinking",
  "low",
];
// env: {PI_CODING_AGENT_DIR:profileDir, LLM_API_KEY, PI_OFFLINE:"1", PATH, HOME}
// stdin = file text; timeout SIGTERM→SIGKILL(5s)
// jsonl-parse.ts: lines→events; last message_end assistant → text + usage + stopReason
// verdict-schema.ts: extract ```json fenced или голый JSON → strict parse:
// {findings:[{kind:enum,line:int,excerpt:string,rationale:string}]}
// verify: excerpt ∈ sourceLines[line-1] (±1 строка tolerance) else drop+diag
````

- [ ] failing tests: parse JSONL fixture; verdict schema accept/reject (лишнее поле, неверный kind); excerpt-verify; timeout kill (fake spawn hang); usage суммируется; prompt файл содержит инструкцию strict-JSON.
- [ ] Slim profile: settings `{defaultProvider:"gateway",defaultModel:"model-a",defaultThinkingLevel:"low",defaultProjectTrust:"never",enableInstallTelemetry:false}`; models.json — gateway provider `{baseUrl:"https://llm.example.com/v1",api:"openai-completions",apiKey:"$LLM_API_KEY",models:[{id:"model-a",...}]}` (скопировать shape из ~/.pi/example/models.json).
- [ ] commit `feat(detectors): pi agent adapter`.

### Task 8: scan-orchestrator (application)

**Files:** `packages/core/src/application/scan-orchestrator.ts`, `semaphore.ts`, тесты.

```ts
export interface ScanConfig {
  readonly targetDir: string; readonly outDir: string;
  readonly streams: readonly DetectorId[];         // default all
  readonly maxFileBytes: number;                   // default 1 MiB
  readonly concurrency: { agw:number; pi:number; ossWorkers:number; files:number };
  readonly piMaxFiles?: number; readonly reveal: boolean;
  readonly cache: {enabled:boolean; dir:string}; readonly configHash:string;
}
export interface ScanOutcome {
  readonly findings: readonly Finding[];
  readonly files: readonly FileVerdict[];          // {path,verdict,reason?,findingIds[]}
  readonly coverage: Record<DetectorId,{checked:number;skipped:number;errors:number}>;
  readonly usage: { piTokens:{input:number;output:number}; piCalls:number };
  readonly durationMs: number;
}
export const runScan = async (cfg:ScanConfig, deps:{detectors:Detector[]; discovery; fileSource; cache:CacheStore; now:()=>number}): Promise<ScanOutcome>;
```

- [ ] failing tests: per-stream семафоры (max in-flight зафиксирован); detector error → verdict error, прогон продолжается; cache-hit → detector не вызван; duplicate sha256 → paths[] всех; skipped-файлы помечены; детерминизм порядка findings (sort by path,kind,line).
- [ ] cache contract (spec «Инкрементальный кэш» + сценарий reveal-bypass): записи per-detector ДО fusion под ключом (sha256, detectorVersion, configHash); при hit находки ре-атрибутируются paths[]/id текущей dedupe-группы; `reveal:true` → `createNullCacheStore()` (spy: 0 вызовов get/set — структурный bypass, не ветка внутри store).
- [ ] Реализация; commit `feat(core): scan orchestrator`.

### Task 9: report package — writer + remediation templates

**Files:** `packages/report/src/{report-writer.ts, summary.ts, remediation.ts, deterministic-json.ts}`, тесты.

- [ ] failing tests: findings.json deterministic (sort+key order, schemaVersion); summary все поля; remediation секции по kind с чекбоксами, без plaintext даже при reveal; excerpt masked by default.
- [ ] Реализация; commit `feat(report): report writer`.

### Task 10: apps/viewer — single-file каталог

**Files:** `apps/viewer/{package.json,vite.config.ts,index.html,src/{main.tsx,app.tsx,model.ts,findings-table.tsx,files-table.tsx,filters.tsx,group-by.tsx,severity-badge.tsx}}`.

- Vite + @vitejs/plugin-react + @tailwindcss/vite + vite-plugin-singlefile; данные: `window.__SCAN_REPORT__` JSON, report-writer подставляет JSON в маркер `__REPORT_JSON__` внутри inline-скрипта `window.__SCAN_REPORT__=…` (build asset `dist/index.html` сохраняет маркер).
- UI: header (target, ts, counts), таб «Файлы» (verdict badge, counts, фильтр есть/нет+директория), таб «Находки» (kind/detector/severity/фильтры + group-by), file detail drawer.
- [ ] failing component tests (jsdom): фильтр «есть тайна» показывает только flagged; group-by kind считает правильно; masked excerpt рендерится как есть.
- [ ] Реализация; `pnpm --filter @codescan/viewer build` → dist/index.html; commit `feat(viewer): catalog UI`.

### Task 11a: jev-judge — opt-in семантический судья (post-pass)

**Files:** `packages/core/src/application/judge.port.ts`, `packages/detectors/src/jev/{jev-judge.adapter.ts,index.ts}`, тесты.

```ts
export interface FindingJudge {
  judge(f: Finding, maskedContext: string): Promise<Confidence>;
}
// jev adapter: POST https://api.typesafe.ai/v1/systemone, Bearer $TYPESAFE_API_KEY,
// {model:"jev-latest", state:{kind,excerpt_masked,path_ext}, questions:{conf:{type:"noul",instructions:"…"}}}
// применяется ТОЛЬКО при --judge=jev и ТОЛЬКО к masked-контенту; stderr warning про egress;
// нет ключа → preflight error при включённом флаге; p95 timeout 10s, 429/5xx → skip без фейла
```

- [ ] failing tests: fetch mock noul→confidence mapping; отсутствие ключа → preflight; unmasked контент никогда не уходит (assert body не содержит raw value).
- [ ] Реализация; commit `feat(detectors): jev opt-in judge`.

### Task 11: apps/cli — composition root + config layer

**Files:** `apps/cli/src/{main.ts,args.ts,preflight.ts,serve.ts,progress.ts}`, `apps/cli/bin/code-scanner` (shebang → dist или tsx-runner), `apps/cli/package.json` (`bin`), `packages/core/src/application/scan-config.ts` (ScanConfig type + defaults + merge precedence — чистый), `packages/core/src/infrastructure/config-file.adapter.ts` (read+validate `code-scanner.config.json`), тесты.

- Config layer (spec cli-contract «Файл конфигурации»): строгий JSON `{streams, concurrency:{agw,pi,ossWorkers,files}, maxFileBytes, cache:{enabled,dir}, domainsFile, namesFile, piMaxFiles, judge, out}`; `--config <path>` явно, иначе auto-discover в корне target-repo; precedence CLI>config>default; unknown keys/type/range ошибки → exit 2 с именем ключа; отсутствие файла — defaults, не ошибка.
- parseArgs через `node:util` parseArgs (strict); preflight: which gitleaks/pi (spawn `--version`), env-ключи включённых потоков, slim-profile sanity, `git rev-parse --is-inside-work-tree` для target; при включённом agw — `GET /agw/v1/health` (без auth, из инструкции AGW v1.0) как проверка доступности.
- AGW-документация (docx v1.0, Downloads/IVA Connect): pending-статус назван `PENDING` (прод отдаёт `CREATED` — принимаем оба, см. detector-remote-agw); beta-контур `beta.api.example.com` ≠ прод-константе адаптера — при необходимости прогона на beta нужен override baseUrl (open question: env `AGW_BASE_URL` с allowlist `*.northwind.example` или оставить фиксированную константу).
- serve: node:http static, loopback only, correct MIME для index.html/json.
- [ ] failing tests: args parse (unknown flag → usage+2); preflight missing env → actionable message; exit codes mapping; serve отдаёт index.html.
- [ ] Реализация + build pipeline (tsc6 emit + fix-esm-extensions adapted); commit `feat(cli): scan/serve commands`.

### Task 12: E2E fixture corpus + gates + docs

**Files:** `fixtures/corpus/` (git repo с закладками: 4 вида находок, чистые файлы, «Иванов»×5, ФИО на границе 16KiB, cp1251-файл, binary, symlink, submodule (gitlink через `git update-index --cacheinfo 160000`), oversized, untracked `secret.env`, враждебный `AGENTS.md`), `e2e/scan.e2e.test.ts` (mocked detectors), `scripts/scale-smoke.ts`, `README.md` usage/threat-model.

- [ ] e2e: runScan над corpus с fake detectors → golden findings.json; два прогона идентичны; `--reveal` вкл/выкл — секрет в/вне отчёта; hostile AGENTS.md — pi spawn args содержат `--no-context-files`.
- [ ] scale-smoke: 5k синтетических файлов, oss+regex only, записать throughput в `docs/perf.md`.
- [ ] Gates green: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm spec:check`.
- [ ] Commit `test: e2e corpus + scale smoke`; финальный astra_reviewer.

### Task 13: dashboard — единый UI + история в SQLite (user decision)

**Принято пользователем:** один UI для всего — история сканов, запуск из
UI, drill-in в каталог. История центральная: `~/.code-scanner/history.db`
через `node:sqlite` (ноль зависимостей, Node 26). `index.html` остаётся
портируемым артефактом; интерактивная поверхность — одна.

**Files:** `apps/dashboard/` (React SPA: история с infinite scroll,
запуск скана по path, drill-in = переиспользованные viewer-компоненты),
`packages/core/src/infrastructure/history.adapter.ts` (node:sqlite writer:
таблицы scans/findings/files, запись из fused-контракта), `apps/cli` —
команда `code-scanner ui` (node:http loopback + API: GET /api/scans
offset-pagination, POST /api/scan, WS/SSE прогресс).

Требования зафиксированы в `specs/dashboard-history/spec.md`:

- [ ] **Живой прогресс**: progress-callback в ScanDeps + SSE/poll в API;
      прогресс-бар done/total + per-stream счётчики.
- [ ] **Остановка и дедлайн**: AbortSignal до detector.scan (уже в
      контракте), stop-кнопка и «остановиться в HH:MM» — статус
      `stopped(manual|deadline)`, частичные результаты сохраняются.
- [ ] **Resume**: инкрементальная запись по группам в history.db →
      ночь-за-ночью окна; повторный прогон не перезапрашивает детекторы
      (content-hash + записанные строки).
- [ ] **Чекбоксы потоков** при запуске (agw/pi/oss-подинструменты/jev) и
      **дозапуск потока на скане из истории** с консолидацией через fusion.
- [ ] **URL-state**: фильтры/группировка/выбранный скан в query — deep links.
- [ ] brainstorming → frontend-design бриф → ревью → сборка (процесс
      обязателен — дизайн под задачу, не шаблон).
- [ ] history writer: транзакционная запись прогона; миграции через
      user_version; без секретов (только masked excerpts; reveal-прогон НЕ
      пишется в историю — или явная метка).

### Task 13a (в составе T11/T13a): pluggable custom-детектор (user decision)

Новая проверка подключается конфигом, без кода — спека
`specs/detector-custom/spec.md`. Адаптер `packages/detectors/src/custom/`
(виды `command`/`http`), секция `customDetectors` в конфиге, wire-форматы:
JSONL-вердикт (как pi) или `{entities:[...]}` + `kindMap` (как agw).
Основной продукт — готовые проверки AGW, pi, Gitleaks и FIO.
Подключение собственной проверки через `command` или `http` — дополнительный
способ расширения, а не основная функция. Документация для ревьюеров —
`docs/architecture.md` («Расширение: новый детектор»).
